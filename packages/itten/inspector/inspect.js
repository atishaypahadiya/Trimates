#!/usr/bin/env node
// Itten inspector. Measures a rendered page up close, against the project's
// system file when one is given, and writes report.json, report.html and
// zoomed crops. See protocol/04-inspect.md.
//
// Usage:
//   node itten/inspector/inspect.js <url> [--system itten.system.json] [--out itten-report]
//        [--fast | --full] [--widths 320:1920:40] [--key-widths 320,768,1440] [--engines webkit,firefox | --no-engines] [--no-motion] [--fail-on error|warning]
//        [--wait-for <selector>] [--settle <ms>] [--reference-index 400] [--slow-to <index>] [--watchdog <minutes>]
//        [--baseline itten-baseline.json] [--write-baseline [itten-baseline.json]] [--page <baseline key>]
//        [--workers N] [--shard i/n | --merge <shard dir>,<shard dir>,...] [--no-breakpoint-widths]
//   node itten/inspector/inspect.js --validate itten.system.json
//   node itten/inspector/inspect.js --version

import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, renameSync, realpathSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platform, release, cpus, totalmem, loadavg } from 'node:os';
import { turnDown } from './turned-down.js';
import { collect } from './collect.js';
import { typography } from './typography.js';
import { structure } from './structure.js';
import { content, focused } from './content.js';
import { PLACEHOLDERS, WRITING } from './patterns.js';
import { motionInit, motionReport, benchmarkIndex } from './motion.js';
import { decodePng, encodePng, upscale, outline } from './png.js';
import { renderHtml } from './report-html.js';
import { readBaseline, asBaseline, writeBaseline, compare, failing } from './baseline.js';
import { container } from './group.js';
import { toFinding, pagePath, REPORT } from './finding.js';
import { readTimings, writeTimings, estimate, record as recordTime, makespan, duration, timingKey } from './timings.js';
import { take as takeLock } from './lock.js';
import { patience, turnedAwaySaid, TurnedAway, watch } from './patience.js';
import { shared } from './shared.js';
import { readArgs, bad, badInput, inputJSON, inputFolder, outputPath, failureText, exitCode, EXIT } from './usage.js';
import { timedIn, judge, environmentCauses, isSoftware, RUNS } from './timing.js';
import { validate } from '../scripts/lib/schema.js';
import { versionLine } from './version.js';
import { scaleKeys, FP } from './fingerprint.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCHEMA = JSON.parse(readFileSync(join(HERE, '..', 'schema', 'system.schema.json'), 'utf8'));
export const VERSION = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8')).version;

export const CHECKS = {
  'page-load': { title: 'Page load', rule: 'CRF-15 · FBK-04' },
  'timed-out': { title: 'Steps that timed out', rule: 'CRF-15' },
  'contrast': { title: 'Text contrast against rendered pixels', rule: 'CRF-14 · COL-01 · WCAG 1.4.3' },
  'font-fallback': { title: 'Font fallback', rule: 'CRF-13' },
  'overflow': { title: 'Overflow', rule: 'CRF-16 · LAY-03 · WCAG 1.4.10' },
  'clipping': { title: 'Clipping', rule: 'CRF-16 · TYP-03 · WCAG 1.4.4' },
  'overlap': { title: 'Overlapping text', rule: 'CRF-16' },
  'heading-divider': { title: 'Heading against the line above it', rule: 'CRF-02' },
  'broken-word': { title: 'Words broken without a hyphen', rule: 'CRF-22' },
  'target-size': { title: 'Target size', rule: 'CRF-17 · INT-01 · INT-02 · WCAG 2.5.8' },
  'spacing-scale': { title: 'Spacing off the scale', rule: 'CRF-01 · CRF-07 · LAY-05' },
  'type-scale': { title: 'Type off the scale', rule: 'CRF-06 · CRF-07 · TYP-06' },
  'text-resize': { title: 'Text ignores the browser text size', rule: 'CRF-16 · TYP-03 · WCAG 1.4.4' },
  'spacing-unit': { title: 'Spacing ignores the browser text size', rule: 'CRF-30 · CRF-01 · WCAG 1.4.4' },
  'near-miss-edge': { title: 'Near-miss edges', rule: 'CRF-04 · LAY-09 · LAY-10' },
  'sibling-gaps': { title: 'Unequal sibling gaps', rule: 'CRF-03 · LAY-05' },
  'radius': { title: 'Radii outside the set', rule: 'CRF-11 · SHP-02' },
  'radius-concentric': { title: 'Non-concentric corners', rule: 'CRF-12 · SHP-01' },
  'hairline-subpixel': { title: 'Hairlines off the pixel grid', rule: 'CRF-08' },
  'widow': { title: 'Widows', rule: 'CRF-21' },
  'orphan': { title: 'Orphans across columns', rule: 'CRF-21' },
  'rag': { title: 'Holes in the rag', rule: 'CRF-22 · TYP-04' },
  'hyphenation': { title: 'Justified text without hyphenation', rule: 'CRF-22' },
  'text-wrap-balance': { title: 'Headings that would balance', rule: 'CRF-23' },
  'text-wrap-pretty': { title: 'Short last lines', rule: 'CRF-23' },
  'line-start': { title: 'Lines that begin with a separator or closing punctuation', rule: 'CRF-31' },
  'hanging-punctuation': { title: 'Punctuation that should hang', rule: 'CRF-24' },
  'optical-margin': { title: 'Display type off its optical edge', rule: 'CRF-25 · CRF-04' },
  'measure': { title: 'Line length of running text', rule: 'TYP-04' },
  'typefaces': { title: 'More typefaces than the system declares', rule: 'TYP-08' },
  'heading-order': { title: 'Headings whose size contradicts their level', rule: 'ACC-02 · TYP-06' },
  'group-ratio': { title: 'Groups closer than the space inside them', rule: 'LAY-06 · CRF-02' },
  'grid': { title: 'Off the declared grid', rule: 'LAY-07 · LAY-09' },
  'undeclared-colour': { title: 'Colours that are none of the roles', rule: 'COL-06' },
  'accent-share': { title: 'A role over its declared share', rule: 'COL-09 · COL-05' },
  'section-density': { title: 'Text per section and per screen', rule: 'WRT-02 · NAV-05' },
  'repeated-copy': { title: 'The same sentence in several sections', rule: 'WRT-02' },
  'placeholder-text': { title: 'Placeholder text', rule: 'WRT-12' },
  'writing-pattern': { title: 'Writing patterns to avoid', rule: 'WRT-02 · WRT-03 · WRT-13 · WRT-14' },
  'image-broken': { title: 'Images that drew nothing', rule: 'CRF-15' },
  'image-scale': { title: 'Images enlarged past their pixels', rule: 'SHP-12' },
  'image-aspect': { title: 'Images stretched out of proportion', rule: 'SHP-11' },
  'focus-visible': { title: 'Focus that cannot be seen', rule: 'INT-10 · WCAG 2.4.7 · WCAG 2.4.13' },
  'flash': { title: 'Flashing', rule: 'CRF-29 · MOT-09 · WCAG 2.3.1' },
  'reduced-motion': { title: 'Motion under Reduce Motion', rule: 'CRF-18 · MOT-08' },
  'motion-timing': { title: 'Durations and easings off the system', rule: 'CRF-26 · MOT-07' },
  'motion-layout': { title: 'Animated layout properties', rule: 'CRF-27' },
  'frame-timing': { title: 'Long animation frames', rule: 'CRF-28 · MOT-11' },
};
const SEVERITY = ['error', 'warning', 'info'];
// Measured fields: values a timing-sensitive check produces, which differ
// between any two runs of the same page (frame counts, durations, settle
// windows, benchmark figures). A finding names them in `measured`; "message"
// there means the numbers in its message. Parity compares every other field
// exactly and reports a difference in a measured one as a note with both
// values (scripts/parity-test.js). Reports saved before 0.3.5 have no
// marker; measuredFields() answers for them from the same table.
// "elements.rect" means the elements' boxes: the motion checks take them
// while the page moves, so they shift by fractions of a pixel between runs.
const MOTION_CHECKS = new Set(['motion-timing', 'motion-layout', 'reduced-motion', 'flash', 'frame-timing']);
export function measuredFields(f) {
  const fp = f.fingerprint ?? `${f.check}|${f.key}`;
  const m = MOTION_CHECKS.has(f.check) ? ['elements.rect'] : [];
  if (f.check === 'frame-timing') m.unshift('count', 'message');   // frames over budget, their durations, the CPU slow-down
  if (f.check === 'page-load' && /\|(never-still|late)$/.test(fp)) m.unshift('message');   // seconds watched, when elements appeared, the settle window
  if (f.check === 'flash' && /\|script$/.test(fp)) m.unshift('message');   // colour changes counted in one second of a script's run
  return m.length ? m : null;
}
const ENGINE_NAMES = { chromium: 'Chromium', webkit: 'WebKit', firefox: 'Firefox' };
// Checks run again in WebKit and Firefox. Spacing and type values are
// computed styles, the same in every engine, so they run in Chromium only.
// Words broken without a hyphen are judged in every engine: where a word
// breaks depends on how each sizes a column. So are lines that begin with a
// separator or closing punctuation (line-start, from typography.js): where a
// line breaks depends on each engine's font metrics.
const ENGINE_CHECKS = ['near-miss-edge', 'sibling-gaps', 'radius', 'radius-concentric', 'target-size', 'overflow', 'clipping', 'overlap', 'broken-word', 'heading-divider', 'hairline-subpixel', 'line-start'];
const LAYOUT = ['spacing-scale', 'type-scale', 'near-miss-edge', 'sibling-gaps', 'radius', 'radius-concentric', 'target-size', 'overflow', 'clipping', 'overlap', 'broken-word', 'heading-divider', 'hairline-subpixel'];
// A last line, or a word, that is one identifier: a URL or a DOI, a host
// with a path, an id behind a scheme-like prefix (arXiv:2108.06305, isbn:,
// urn:: a word, a colon, and a run holding a digit), or a file or
// repository path (a token with an underscore, two slashes, or a slash and
// a file extension; "and/or" is a word). None can be reworded or
// hyphenated. widow does not count one as a widow, and broken-word does not
// judge where one breaks. Passed to the page as a string.
const IDENTIFIER = String.raw`^(https?:\/\/|www\.|doi:)|^[\w-]+(\.[\w-]+)+\/\S|^[a-z][a-z0-9+.-]*:\S*\d\S*$|^\S*\w_\w\S*$|^\S*\/\S*\/\S*$|^\S*\/\S*\.[a-z0-9]{1,8}[.,;:)\]]*$`;
const TEXT200 = ['overflow', 'clipping', 'overlap'];
// Typographic checks run in Chromium at every width of the sweep: line
// breaking differs between engines, and these judge Chromium's lines. The
// optical edge is measured from pixels at the key widths.
const TYPO = ['widow', 'orphan', 'rag', 'hyphenation', 'text-wrap-balance', 'text-wrap-pretty', 'hanging-punctuation', 'line-start', 'measure'];
// Structure against what the page and the system file declare
// (structure.js), in Chromium at every width of the sweep, in light mode.
const STRUCT = ['heading-order', 'group-ratio', 'grid', 'undeclared-colour', 'accent-share'];
// The page's text and images (content.js), with structure; focus-visible
// from the keyboard, in Chromium at every width of the sweep, in light mode.
const CONTENT = ['section-density', 'repeated-copy', 'placeholder-text', 'writing-pattern', 'image-broken', 'image-scale', 'image-aspect'];
const VIEW_H = 900;
export const DEFAULT_WIDTHS = [320, 768, 1440, 1920];
// Android's compact width class is under 600 dp, where 99.96% of phones in
// portrait fall (reference/SOURCES.md, S25). Under this width a pass's
// context is a phone: the meta viewport, touch, and (hover: none) and
// (pointer: coarse) apply as they do on one. Firefox has no isMobile; there
// it is touch only. A resize pass starts narrow and ends wide in one
// context, so it stays a desktop window.
export const PHONE_WIDTH = 600;
export const FULL_WIDTHS = Array.from({ length: 41 }, (_, i) => 320 + i * 40);
// The fast tier, after each change: three widths, so a value's fluidity can
// still be judged; Chromium only; layout, line and structure checks only.
export const FAST_WIDTHS = [320, 768, 1440];
// Every pass of a run, in order: the breakpoint scan; light at 100% text,
// every layout and line check; contrast and fonts at the key widths, light
// and dark; 200% text; the resize pass; device pixel ratio 2; WebKit and
// Firefox; motion.
export const PASSES = ['scan', 'light', 'contrast', '200', 'resize', '2x', 'engines', 'motion'];
export const FAST_PASSES = ['light'];
export const FAST_CHECKS = [...new Set(['spacing-scale', 'type-scale', 'near-miss-edge', 'sibling-gaps', 'radius', 'radius-concentric', 'target-size', 'overflow', 'clipping', 'overlap', 'broken-word', 'heading-divider', 'hairline-subpixel', 'widow', 'orphan', 'rag', 'hyphenation', 'text-wrap-balance', 'text-wrap-pretty', 'hanging-punctuation', 'line-start', 'measure', 'heading-order', 'group-ratio', 'grid', 'undeclared-colour', 'accent-share', ...CONTENT, 'focus-visible', 'page-load'])];
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong', '-apple-system', 'blinkmacsystemfont']);
const PLATFORM_UI = /^(segoe ui|roboto|helvetica neue|helvetica|arial|ubuntu|oxygen|oxygen-sans|cantarell|fira sans|droid sans|noto sans|open sans|sf pro( text| display)?|san francisco|liberation sans)$/i;

// The WebGL renderer the page's browser draws with, run in the page.
export const webglRenderer = () => {
  const gl = document.createElement('canvas').getContext('webgl');
  const e = gl?.getExtension('WEBGL_debug_renderer_info');
  return gl ? (e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : null;
};

export function loadSystem(path) {
  const system = JSON.parse(readFileSync(path, 'utf8'));
  return { system, errors: systemErrors(system) };
}

export function systemErrors(system) {
  const errors = validate(SCHEMA, system);
  // Relations the schema cannot express.
  (system?.type?.scale || []).forEach((st, i) => {
    const f = st.fluid;
    if (f && !(f.min < f.max)) errors.push(`.type.scale[${i}].fluid: min must be smaller than max`);
    if (f && !(f.minWidth < f.maxWidth)) errors.push(`.type.scale[${i}].fluid: minWidth must be smaller than maxWidth`);
  });
  return errors;
}

// ------------------------------------------------------------- colour maths
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
export const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
export const blend = (fg, a, bg) => fg.slice(0, 3).map((v, i) => v * a + bg[i] * (1 - a));

// ------------------------------------------------------------------ helpers
const rangeText = (ws) => {
  const s = [...new Set(ws)].sort((a, b) => a - b), out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] - s[j] === 40) j++;
    out.push(j > i ? `${s[i]}–${s[j]}` : String(s[i]));
    i = j;
  }
  return out.join(', ');
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const and = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1) : xs.join(''));

// Words broken without a hyphen, across every pass that saw them: one clause
// per set of widths that broke the same words. entries: [{ at, words,
// advice, cells: [min, max] | where }], at as "320 px" or "320 px in WebKit".
export function brokenWordMessage(entries, nCells = 2) {
  const all = [...new Set(entries.flatMap((e) => e.words))];
  const sets = new Map();
  for (const e of entries) {
    const k = e.words.join('\u0000');
    if (!sets.has(k)) sets.set(k, { words: e.words, at: [] });
    if (!sets.get(k).at.includes(e.at)) sets.get(k).at.push(e.at);
  }
  // "320, 360 and 400 px, 320 px in WebKit"
  const atText = (ats) => {
    const by = new Map();
    for (const a of ats) {
      const m = String(a).match(/^(\d+(?:\.\d+)?) px(.*)$/);
      const [n, rest] = m ? [m[1], m[2]] : [a, null];
      const k = rest ?? '\u0000' + a;
      if (!by.has(k)) by.set(k, { rest, ns: [] });
      by.get(k).ns.push(n);
    }
    return [...by.values()].map((g) => (g.rest === null ? g.ns[0] : `${and(g.ns)} px${g.rest}`)).join(', ');
  };
  const r2 = (v) => String(Math.round(v * 100) / 100);
  const cells = entries.filter((e) => e.cells);
  const where = cells.length
    ? (() => { const lo = Math.min(...cells.map((e) => e.cells[0])), hi = Math.max(...cells.map((e) => e.cells[1])); return `in ${nCells === 1 ? 'a table cell' : 'table cells'} ${r2(lo)}${hi - lo > 0.5 ? ` to ${r2(hi)}` : ''} px wide`; })()
    : entries[0].where;
  const clauses = [...sets.values()].map((g, i) => `${i ? 'at' : 'At'} ${atText(g.at)}: ${g.words.map((w) => `"${w}"`).join(', ')}`);
  return `${all.length === 1 ? 'A word is' : `${all.length} words are`} broken without a hyphen ${where}. ${clauses.join('; ')}. ${entries[0].advice}`;
}
const families = (stack) => stack.match(/"[^"]*"|'[^']*'|[^,]+/g).map((f) => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const loose = (a, b) => { a = norm(a); b = norm(b); return !!a && !!b && (a === b || a.startsWith(b) || b.startsWith(a)); };
// What Linux draws a family with that Windows and macOS bring: made to its widths, so a line breaks where it does for a
// visitor. A family that visitors may lack too, such as Calibri, is not among them.
const STAND_INS = [
  [['Arial', 'Helvetica'], ['Liberation Sans', 'Arimo', 'Nimbus Sans', 'Nimbus Sans L']],
  [['Courier New', 'Courier'], ['Liberation Mono', 'Cousine', 'Nimbus Mono PS', 'Nimbus Mono L']],
  [['Times New Roman', 'Times'], ['Liberation Serif', 'Tinos', 'Nimbus Roman', 'Nimbus Roman No9 L']],
  [['Georgia'], ['Gelasio']],
].map((pair) => pair.map((names) => new Set(names.map(norm))));
export const drawnBy = (family, font) => loose(family, font.name) || loose(family, font.ps) || STAND_INS.some(([own, by]) => own.has(norm(family)) && by.has(norm(font.name)));

// ---------------------------------------------------------------- timeouts
// A step that does not finish in time. Nothing in a browser is allowed to
// hold the run: a page that blocks its main thread, a renderer that dies,
// a browser that stops answering. within() races the work against a timer;
// the work is abandoned, not stopped, so the caller closes the browser
// context it ran in, which ends it.
// The step of the frame clock that has a limit of its own (TIMEOUTS.frame).
export const FRAME_STEP = 'a frame callback of the page';
export class StepTimeout extends Error {
  constructor(step, ms) {
    super(`${step} did not finish within ${Math.round(ms / 1000)} s`);
    this.step = step; this.ms = ms;
  }
}
export function within(ms, step, work) {
  mark(step);
  const p = Promise.resolve().then(work);
  // The abandoned work rejects once its context is closed; that is expected.
  p.catch(() => {});
  let t;
  return Promise.race([p, new Promise((_, reject) => { t = setTimeout(() => reject(new StepTimeout(step, ms)), ms); })]).finally(() => clearTimeout(t));
}
// The limits, in seconds on a machine at a benchmark index of 1600 or more,
// multiplied by the settle scale (settleTiming) on a slower one. A load is
// at most 60 s to the load event, 10 s for the network, 30 s for
// --wait-for, 8 s of scrolling and the 15 s settle ceiling: 123 s.
// frame: one step of the frame clock (contrastAcrossFrames). On that clock
// performance.now() and Date.now() do not move within a frame, so a callback
// that waits on them never returns; the step is abandoned, not the width.
export const TIMEOUTS = { load: 180, check: 120, width: 420, motion: 480, close: 30, frame: 10 };

// The watchdog, for what the limits do not catch: a run that makes no
// progress (no step begun, no line logged) for `minutes` prints the last
// step and exits with code 124, as timeout(1) does. It never fires before
// the longest single limit has run out (atLeast).
const progress = { at: Date.now(), step: 'starting' };
export function mark(step) { progress.at = Date.now(); progress.step = step; }
export function startWatchdog(minutes, exit = (code) => process.exit(code), stopped = () => {}, write = (m) => process.stderr.write(m)) {
  let limit = minutes * 60000;
  mark('starting');
  const dog = setInterval(() => {
    const idle = Date.now() - progress.at;
    if (idle < limit) return;
    write(`\nITTEN watchdog: no progress for ${idle < 60000 ? `${Math.round(idle / 1000)} s` : `${(idle / 60000).toFixed(1)} min`}. Last step: ${progress.step} (begun ${new Date(progress.at).toISOString()}). Stopping with exit code 124.\n`);
    clearInterval(dog);
    stopped(`no progress for ${Math.round(idle / 1000)} s; last step: ${progress.step}`);
    exit(124);
  }, Math.min(30000, Math.max(100, limit / 4)));
  dog.unref();
  return { stop: () => clearInterval(dog), atLeast: (ms) => { limit = Math.max(limit, ms); } };
}

// report/1 for a run that judged nothing (schema/report.schema.json). A gate
// reads the status before the findings, so its empty list never reads as clean.
export function refusedReport(url, reason, started = new Date()) {
  return { schema: REPORT, specialist: 'itten', version: VERSION, status: 'refused', reason, subject: url, started: new Date(started).toISOString(), tool: 'itten-inspector', date: new Date().toISOString(), findings: [] };
}

// A style of Itten's own on the page. A page may forbid inline styles
// (Content-Security-Policy, style-src), and a <style> element put in then does
// nothing, without an error: the text that was to be hidden stays, and is
// measured as its own background. A constructed sheet is not inline, so it
// applies, and the page's own policy stays in force.
export const wear = (page, id, css) => page.evaluate(([i, c]) => {
  const s = new CSSStyleSheet();
  s.replaceSync(c);
  (window.__ittenSheets ??= new Map()).set(i, s);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
}, [id, css]);
export const shed = (page, id) => page.evaluate((i) => {
  const s = window.__ittenSheets?.get(i);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets].filter((x) => x !== s);
}, id);

async function settle(page) {
  await page.evaluate(() => new Promise((r) => { const raf = window.__ittenFrames?.raf ?? requestAnimationFrame; raf(() => raf(r)); }));
  // Let finite transitions and animations (fades, reveals) finish, so every
  // engine is measured at rest. Infinite ones are left running; capped at 2 s.
  await page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))),
    new Promise((r) => setTimeout(r, 2000)),
  ])).catch(() => {});
  await page.waitForTimeout(120);
}

// focus-visible (INT-10, WCAG 2.4.7): Tab through the page, as a keyboard
// user does, so :focus-visible applies. At each stop the area around the
// element is captured focused and then blurred; WCAG's focus indicator is
// "pixels that are changed", and a pixel counts as changed at the 3:1 change
// of contrast SC 2.4.13 measures. Text fields are left out: WCAG counts their caret, and a caret
// blinks. An element drawn off the screen when focused cannot be judged here.
// The light pass holds animations still (freeze), so a ring that arrives by a
// transition would never arrive: for this check only, transitions take no
// time. The first 40 stops, as the motion pass takes.
const FOCUS_STOPS = 40, FOCUS_PAD = 8, FOCUS_CONTRAST = 3, FOCUS_FAINT = 1.5, FOCUS_SEEN = 0.5;
// The area, in CSS px², of the pixels whose focused colour has at least 3:1
// contrast with the same pixel unfocused (WCAG 2.2, SC 2.4.13). Pixels that
// focus only nudges, as antialiasing, fall below it (its Note 3).
// faint is the area that changed by less than that and still shows, ratio the
// contrast most of it has, and under what it is drawn over there.
function indicatorArea(a, b, cssWidth) {
  const x = decodePng(a), y = decodePng(b);
  if (x.width !== y.width || x.height !== y.height || x.channels !== y.channels) return { area: Infinity, faint: 0 };
  let n = 0;
  const pale = new Map();
  for (let i = 0; i < x.data.length; i += x.channels) {
    const p = lum([x.data[i], x.data[i + 1], x.data[i + 2]]), q = lum([y.data[i], y.data[i + 1], y.data[i + 2]]);
    const ratio = (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05);
    if (ratio >= FOCUS_CONTRAST) n++;
    else if (ratio >= FOCUS_FAINT) { const r = Math.floor(ratio * 10) / 10; const one = pale.get(r) ?? { ratio: r, n: 0, under: q }; one.n++; pale.set(r, one); }
  }
  const scale = x.width / cssWidth;
  const most = [...pale.values()].sort((s, t) => t.n - s.n);
  return { area: n / (scale * scale), faint: most.reduce((s, v) => s + v.n, 0) / (scale * scale), ratio: most[0]?.ratio, under: most[0]?.under };
}
async function focusIssues(page) {
  const issues = [], tally = { judged: 0, meets: 0, browser: 0 };
  // Tab moves every box that scrolls, not only the page, and the contrast pass that follows measures what is in sight.
  const start = await page.evaluateHandle(() => {
    document.activeElement?.blur?.();
    return { x: window.scrollX, y: window.scrollY, boxes: [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight || e.scrollWidth > e.clientWidth).map((e) => [e, e.scrollLeft, e.scrollTop]) };
  });
  await wear(page, '__itten-focus', '*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; }');
  const still = () => page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))),
    new Promise((r) => setTimeout(r, 600)),
  ])).catch(() => {});
  const cdp = await page.context().newCDPSession(page).catch(() => null);
  if (cdp) await cdp.send('Animation.enable').catch(() => {});
  const hold = (rate) => cdp?.send('Animation.setPlaybackRate', { playbackRate: rate }).catch(() => {});
  const seen = new Set(), faint = new Map();
  try {
    for (let i = 0; i < FOCUS_STOPS; i++) {
      await page.keyboard.press('Tab');
      await still();
      // Tab scrolls a stop just inside the screen's edge, where a ring drawn
      // outside it would be cut off; in the middle, all of it is seen.
      await page.evaluate(() => document.activeElement?.scrollIntoView?.({ block: 'center', inline: 'nearest' })).catch(() => {});
      const f = await page.evaluate(focused, FOCUS_PAD);
      if (!f || seen.has(f.element.sel)) break;
      seen.add(f.element.sel);
      if (f.offscreen || f.typing || f.view.width < 1 || f.view.height < 1) continue;
      // An animation that never ends (a pulse, a growing box above) moves
      // what is under the clip between the two shots, so animations are held
      // for them. The stop's own finite animations have finished by now.
      await hold(0);
      // A picture of the whole page gives the page another height, and a box that scrolls inside it moves what it holds.
      const shot = () => page.screenshot({ clip: f.view });
      const on = await shot();
      await page.evaluate(() => document.activeElement?.blur?.());
      const off = await shot();
      await hold(1);
      // Back to the element, so the next Tab goes on from it.
      await page.evaluate((sel) => { try { document.querySelector(sel)?.focus({ preventScroll: true }); } catch {} }, f.element.sel);
      tally.judged++;
      // Areas of a 1 and a 2 CSS px perimeter of the box, a rounded rectangle
      // of radius r: 2w + 2h - (8 - 2π)r and 4w + 4h - (16 - 4π)r (Understanding
      // 2.4.13). 2.4.7 sets no size. A 1 px ring open or cut off on one side
      // still shows a reader where they are, so Itten fails an indicator under
      // half of a 1 px ring: a line along one edge, or none.
      const change = indicatorArea(on, off, f.view.width), area = Math.round(change.area), what = f.element.label.split('.')[0], { w: bw, h: bh, r } = f.box;
      const thin = Math.round(2 * bw + 2 * bh - (8 - 2 * Math.PI) * r), full = Math.round(4 * bw + 4 * bh - (16 - 4 * Math.PI) * r);
      if (area < thin * FOCUS_SEEN && area + change.faint >= thin * FOCUS_SEEN) {
        const one = faint.get(f.ring) ?? { elements: [], ratios: [], whole: [] };
        one.elements.push(f.element);
        one.ratios.push(change.ratio);
        // The ring's own colour drawn without its transparency, over the same ground.
        const thinned = /rgba\((\d+), (\d+), (\d+), 0?\.\d+\)/.exec(f.ring);
        if (thinned) { const c = lum(thinned.slice(1, 4).map(Number)); one.whole.push((Math.max(c, change.under) + 0.05) / (Math.min(c, change.under) + 0.05)); }
        faint.set(f.ring, one);
        continue;
      }
      if (area < thin * FOCUS_SEEN) {
        issues.push({ check: 'focus-visible', severity: 'error', key: f.element.sel, count: 1, marks: [], crop: 'union', elements: [f.element],
          message: `Focus not visible: focus on this ${what} changes ${area} px² by 3:1 or more, less than half of a 1 px line around it (${thin} px²), so a keyboard user cannot see where they are (WCAG 2.4.7; change of contrast and perimeter as SC 2.4.13 measures them; failure F78).` });
        continue;
      }
      // The browser's own indicator is outside 2.4.13 (its second exception).
      if (f.ua) { tally.browser++; continue; }
      if (area >= full) { tally.meets++; continue; }
      issues.push({ check: 'focus-visible', severity: 'info', key: `2.4.13|${f.element.sel}`, count: 1, marks: [], crop: 'union', elements: [f.element],
        message: `Focus on this ${what} is visible, but it changes ${area} px² by 3:1 or more, under the 2 px perimeter WCAG 2.4.13 Focus Appearance (AAA) asks for (${full} px²).` });
    }
    // One ring drawn alike on many elements is one style, and one change.
    for (const [ring, { elements, ratios, whole }] of faint) {
      const best = whole.length ? Math.floor(Math.min(...whole) * 10) / 10 : 0;
      issues.push({ check: 'focus-visible', severity: 'warning', key: `faint|${ring}`, count: elements.length, marks: [], crop: 'each', elements,
        message: `Focus is faint on ${plural(elements.length, 'element')}: the ring they share has ${Math.min(...ratios).toFixed(1)}:1 against what is behind it, and it takes 3:1 to be seen by people with weak sight (WCAG 1.4.11). It is one style: ${ring}.${best >= FOCUS_CONTRAST ? ` Without its transparency it has ${best.toFixed(1)}:1.` : ''}` });
    }
  } finally {
    await hold(1);
    await cdp?.detach().catch(() => {});
    await page.evaluate(({ x, y, boxes }) => {
      document.activeElement?.blur?.();
      for (const [e, left, top] of boxes) if (e.scrollLeft !== left || e.scrollTop !== top) e.scrollTo({ left, top, behavior: 'instant' });
      window.scrollTo(x, y);
    }, start).catch(() => {});
    await start.dispose().catch(() => {});
    await shed(page, '__itten-focus').catch(() => {});
  }
  return { issues, tally };
}

// The contrast pass asks the browser for the page's own source again. A
// service worker takes that for a request, answers it wrong, and the job was
// dropped as one whose server had failed. A first visit has no worker either.
export const NO_WORKER = { serviceWorkers: 'block' };
const READS = /^(GET|HEAD)$/;
// A page can send something as it opens, or as it is left. On a person's own running app only reading goes through.
// held: told the address of a page whose sending was held back.
export async function readOnly(ctx, held = () => {}) {
  // A page that is closing outlives the route, so what it sends then is stopped inside the page, before its own scripts run.
  await ctx.addInitScript(() => {
    let left = false;
    addEventListener('pagehide', () => { left = true; }, true);
    const { fetch, XMLHttpRequest: X } = window, { sendBeacon } = Navigator.prototype, { send } = X.prototype;
    window.fetch = function (...a) { return left ? Promise.reject(new TypeError('Failed to fetch')) : fetch.apply(this, a); };
    Navigator.prototype.sendBeacon = function (...a) { return left ? true : sendBeacon.apply(this, a); };
    X.prototype.send = function (...a) { if (!left) send.apply(this, a); };
  });
  const from = (page) => { try { held(page().url()); } catch { /* the page is gone */ } };
  await ctx.route('**/*', (r) => { if (READS.test(r.request().method())) return r.fallback(); from(() => r.request().frame().page()); return r.abort('blockedbyclient'); });
  // A socket opens with a GET, and any message on it may be a write. A dev server's own socket says nothing about the page.
  await ctx.routeWebSocket(/.*/, (ws) => {
    ws.connectToServer();
    ws.onMessage((m) => { if (!/\/_next\//.test(ws.url()) && !/"(type|event)"\s*:\s*"ping"/.test(String(m))) from(() => ctx.pages()[0]); });
  });
}

// Returns whether the network went quiet within 10 s of the load event,
// with o.waitFor whether that selector appeared within 30 s, and whether the
// page went still (see waitStill) at least `until` ms after the load event.
export async function load(page, url, o = {}, T = null, until = 0) {
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  return loaded(page, o, T, until);
}
// The same for a page that is open already.
export async function loaded(page, o = {}, T = null, until = 0) {
  const networkIdle = await page.waitForLoadState('networkidle', { timeout: 10000 }).then(() => true, () => false);
  const waited = o.waitFor ? await page.waitForSelector(o.waitFor, { state: 'attached', timeout: 30000 }).then(() => true, () => false) : null;
  // Scroll through once so lazy content and reveal-on-scroll elements render.
  await page.evaluate(async () => {
    const step = innerHeight * 0.8;
    const t0 = performance.now();
    for (let y = 0; y < document.documentElement.scrollHeight && y < 40000 && performance.now() - t0 < 8000; y += step) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
    scrollTo(0, 0);
    await document.fonts.ready;
  });
  await page.waitForTimeout(500 + (o.settle || 0));
  const still = T ? (await waitStill(page, T, until)).still : null;
  return { networkIdle, waited, still };
}

// The watch load, at the first width: nothing is scrolled or measured, so
// what the page adds and when is its own doing. It runs until the horizon
// and then until the page has been still for the settle window, at most
// the ceiling. Returns the late elements and when the last one came.
async function watchLoad(page, url, o, T) {
  await firstLoad(page, url, { waitUntil: 'load', timeout: 60000 });
  const networkIdle = await page.waitForLoadState('networkidle', { timeout: 10000 }).then(() => true, () => false);
  const waited = o.waitFor ? await page.waitForSelector(o.waitFor, { state: 'attached', timeout: 30000 }).then(() => true, () => false) : null;
  const st = await waitStill(page, T, T.horizon);
  const late = await page.evaluate(() => window.__ittenLate?.late() ?? []);
  const until = late.length ? Math.max(...late.map((e) => e.t)) : 0;
  return { networkIdle, waited, still: st.still, quietAt: st.quietAt == null ? null : Math.round(st.quietAt), watched: Math.round(st.sinceLoad ?? 0), late, until };
}

// ------------------------------------------------------ late content
// Installed before any page script runs, with the settle window W in ms.
// It notes when each element is added and when the page first goes still:
// W ms after the load event, or after the last element added since, with
// nothing added. Elements added after that, still drawn, and whose selector
// and text were not drawn when the page went still, are late: anything that
// takes the page as finished once it goes still (a screenshot, a test, a
// reader) sees it without them. Times come from the page's own clock, in ms
// after the load event, so they do not depend on when the inspector looks.
// Elements the inspector adds (style, data-itten-*) are not counted.
// Frozen captures. Every page counts its animation frames (the frames in
// which its own requestAnimationFrame callbacks ran) and can be held: while
// it is, those callbacks wait, so a canvas or WebGL loop stops drawing and
// its last frame stays on screen. The crops are taken with the page held
// once it has settled, and the report records the frame. With stop set
// (inspect's atFrame), the page holds itself once that many frames have
// run, so a page whose drawing depends only on its frames is captured again
// at the same frame. freeze() below also holds CSS and Web Animations. The
// inspector's own waits for a frame use raf, which is never held.
function frameInit(stop) {
  const raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window);
  let frames = 0, last = null, held = [], frozen = false, next = 1e9;
  const ran = (t) => { if (t !== last) { last = t; frames++; } };
  window.requestAnimationFrame = (cb) => {
    if (frozen) { const id = next++; held.push([id, cb]); return id; }
    const id = raf((t) => {
      if (stop && frames >= stop && t !== last) { frozen = true; held.push([id, cb]); return; }
      ran(t); cb(t);
    });
    return id;
  };
  window.cancelAnimationFrame = (id) => { held = held.filter(([i]) => i !== id); caf(id); };
  Object.defineProperty(window, '__ittenFrames', { value: {
    raf,
    stopAt: () => stop,
    count: () => frames,
    held: () => frozen,
    freeze: () => { frozen = true; },
    thaw: () => { frozen = false; stop = 0; const h = held; held = []; for (const [, cb] of h) raf((t) => { ran(t); cb(t); }); },
  } });
}

// Frames that repeat (contrast over a moving background). A page loaded with
// this script has a frame clock: its requestAnimationFrame callbacks never
// run on their own, and performance.now(), Date and the time handed to a
// frame's callbacks all read n frames of 1/60 s, n being how many frames
// step() has run. Math.random is seeded. So a scene that draws from any of
// those clocks, or from a count of its frames, draws the same pixels at
// frame n on every load. What it cannot hold: an animated image, and a
// scene that draws from something else (the network, another worker).
export const FRAMES = { count: 12, every: 20, ms: 1000 / 60 };
function fixedFramesInit(seed) {
  const raf = window.requestAnimationFrame.bind(window);
  let n = 0, held = [], next = 1;
  const now = () => n * (1000 / 60);
  window.requestAnimationFrame = (cb) => { const id = next++; held.push([id, cb]); return id; };
  window.cancelAnimationFrame = (id) => { held = held.filter(([i]) => i !== id); };
  try { Object.defineProperty(window.performance, 'now', { value: () => now(), configurable: true }); } catch { /* left as it is */ }
  const RealDate = Date, epoch = 1767225600000;   // 1 January 2026, UTC
  function FixedDate(...a) {
    if (!new.target) return new RealDate(epoch + now()).toString();
    return Reflect.construct(RealDate, a.length ? a : [epoch + now()], new.target);
  }
  Object.setPrototypeOf(FixedDate, RealDate);
  FixedDate.prototype = RealDate.prototype;
  FixedDate.now = () => epoch + now();
  window.Date = FixedDate;
  let a = (seed >>> 0) || 1;
  Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  Object.defineProperty(window, '__ittenFrames', { value: {
    raf,
    fixed: true,
    stopAt: () => 0,
    count: () => n,
    held: () => true,
    freeze: () => {},
    thaw: () => {},
    // Runs k frames: each calls the callbacks waiting for it with the frame
    // clock's time. With advance false the clock stays (a frame drawn again,
    // after the colour scheme changed).
    step: (k, advance = true) => {
      for (let i = 0; i < k; i++) {
        if (advance) n++;
        const h = held; held = [];
        const t = now();
        for (const [, cb] of h) { try { cb(t); } catch (e) { setTimeout(() => { throw e; }); } }
      }
      return n;
    },
  } });
}

// Holds the page for a capture: its animation frames, and every CSS and Web
// Animation at playback rate 0. Returns the frame captured (the document
// timeline's time and how many animation frames had run) and thaw().
export async function freeze(page) {
  // A page asked to hold at a frame (atFrame) is captured there: wait for it.
  await page.waitForFunction(() => { const F = window.__ittenFrames; return !F || !F.stopAt() || F.held(); }, null, { polling: 100, timeout: 60000 }).catch(() => {});
  const cdp = await page.context().newCDPSession(page).catch(() => null);
  if (cdp) { await cdp.send('Animation.enable').catch(() => {}); await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 }).catch(() => {}); }
  const frame = await page.evaluate(() => { window.__ittenFrames?.freeze(); return { frames: window.__ittenFrames?.count() ?? null, time: Math.round((document.timeline.currentTime ?? 0) * 10) / 10 }; }).catch(() => ({ frames: null, time: null }));
  return {
    frame,
    thaw: async () => {
      if (cdp) { await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 }).catch(() => {}); await cdp.detach().catch(() => {}); }
      await page.evaluate(() => window.__ittenFrames?.thaw()).catch(() => {});
    },
  };
}

function lateInit(W) {
  const L = (window.__ittenLate = { W, loadAt: null, lastAdd: 0, quietAt: null, times: new WeakMap() });
  const sel = (el) => {
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && document.querySelectorAll('#' + el.id).length === 1) return '#' + el.id;
    if (el === document.body) return 'body';
    const p = el.parentElement, same = p ? [...p.children].filter((c) => c.localName === el.localName) : [];
    return (p ? sel(p) + ' > ' : '') + el.localName + (same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : '');
  };
  const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' ').replace(/\s+/g, ' ').trim();
  // Ids that differ only by a counter (arc-3, arc-15) name the same thing
  // drawn again, as a chart does on every resize.
  const key = (el) => sel(el).replace(/#[A-Za-z][\w-]*/g, (id) => id.replace(/\d+/g, 'N')) + '|' + own(el).slice(0, 80);
  const UNDRAWN = /^(script|style|template|noscript|link|meta|title|base)$/;
  const drawn = () => (document.body ? [...document.body.querySelectorAll('*')] : []).filter((el) => !UNDRAWN.test(el.localName) && el.getClientRects().length);
  // data-itten-ignore="page-load" on the element itself, or on a container
  // that also has data-itten-ignore-subtree (a carousel, a live feed).
  const ignored = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (!e.hasAttribute('data-itten-ignore') || (e !== el && !e.hasAttribute('data-itten-ignore-subtree'))) continue;
      if (/(^|\s)(page-load|all)(\s|$)/.test(e.getAttribute('data-itten-ignore'))) return true;
    }
    return false;
  };
  const ours = (el) => [...el.attributes].some((a) => a.name.startsWith('data-itten-') && a.name !== 'data-itten-ignore' && a.name !== 'data-itten-ignore-subtree');
  // When an element, or the nearest ancestor, was added.
  const added = (el) => { let a = el, t; while (a && (t = L.times.get(a)) === undefined) a = a.parentElement; return t; };
  new MutationObserver((list) => {
    const t = performance.now();
    for (const m of list) for (const n of m.addedNodes) {
      if (n.nodeType !== 1 || UNDRAWN.test(n.localName) || ours(n) || ignored(n)) continue;
      if (!L.times.has(n)) L.times.set(n, t);
      L.lastAdd = t;
    }
  }).observe(document, { childList: true, subtree: true });
  const watch = () => {
    const from = Math.max(L.lastAdd, L.loadAt), still = performance.now() - from;
    if (still < W) { setTimeout(watch, Math.max(20, W - still)); return; }
    L.quietAt = from + W;
    const before = drawn().filter((el) => !(added(el) > L.quietAt));
    L.keys = new Set(before.map(key));
  };
  addEventListener('load', () => { L.loadAt = performance.now(); setTimeout(watch, W); });
  // For the inspector, in ms after the load event (null before it).
  L.status = () => {
    if (L.loadAt === null) return { sinceLoad: null };
    const now = performance.now(), from = Math.max(L.lastAdd, L.loadAt);
    return { sinceLoad: now - L.loadAt, still: now - from, quietAt: L.quietAt === null ? null : L.quietAt - L.loadAt };
  };
  L.late = () => {
    if (L.quietAt === null) return [];
    const els = drawn().filter((el) => added(el) > L.quietAt && !L.keys.has(key(el)) && !ignored(el));
    const set = new Set(els);
    return els.filter((el) => !set.has(el.parentElement)).slice(0, 50).map((el) => {
      let text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length > 40) text = text.slice(0, 39) + '…';
      return { t: Math.round(added(el) - L.loadAt), sel: sel(el), label: el.localName + (el.classList[0] ? '.' + el.classList[0] : '') + (text ? ` "${text}"` : '') };
    });
  };
}

// Which media and container queries hold at this width, as a string: two
// widths with different strings lie on two sides of a breakpoint. Media
// queries are asked of matchMedia; a container query is asked of the engine
// by a probe set in each container it can apply to (up to 20 per rule), the
// probe styled by a copy of the rule. Runs in the page.
function breakpointState() {
  const media = [], cont = [];
  const walk = (rules) => {
    for (const r of rules) {
      if (r instanceof CSSMediaRule) { media.push(r.media.mediaText); walk(r.cssRules); }
      else if (typeof CSSContainerRule !== 'undefined' && r instanceof CSSContainerRule) { cont.push(r); walk(r.cssRules); }
      else if (r instanceof CSSImportRule) { if (r.media?.mediaText) media.push(r.media.mediaText); try { if (r.styleSheet) walk(r.styleSheet.cssRules); } catch { /* cross-origin */ } }
      else if (r.cssRules) walk(r.cssRules);
    }
  };
  for (const sh of document.styleSheets) {
    if (sh.media?.mediaText) media.push(sh.media.mediaText);
    try { walk(sh.cssRules); } catch { /* cross-origin sheet */ }
  }
  const out = [...new Set(media)].filter((t) => /width|aspect-ratio|orientation/.test(t)).map((t) => (matchMedia(t).matches ? '1 ' : '0 ') + t);
  if (cont.length) {
    const containers = [...document.querySelectorAll('*')].filter((el) => getComputedStyle(el).containerType !== 'normal');
    const style = new CSSStyleSheet();
    style.replaceSync(cont.map((r, i) => `@container ${r.conditionText} { [data-itten-probe="${i}"] { --itten-probe-${i}: 1; } }`).join('\n'));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
    cont.forEach((r, i) => {
      const name = r.containerName;
      const els = containers.filter((el) => !name || getComputedStyle(el).containerName.split(/\s+/).includes(name)).slice(0, 20);
      for (const el of els) {
        const probe = document.createElement('span');
        probe.setAttribute('data-itten-probe', String(i));
        probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
        el.append(probe);
        out.push((getComputedStyle(probe).getPropertyValue(`--itten-probe-${i}`).trim() ? '1 ' : '0 ') + r.conditionText);
        probe.remove();
      }
    });
    document.adoptedStyleSheets = [...document.adoptedStyleSheets].filter((x) => x !== style);
  }
  return out.join('\n');
}

// Pairs of widths for the resize pass: each two neighbouring widths of the
// sweep with a breakpoint between them, both ways, and the narrowest width
// to the widest key width and back.
export function resizePairs(widths, sigs, wide) {
  const ws = widths.filter((w) => sigs.has(w));
  const pairs = [];
  const add = (a, b) => { if (a !== b && !pairs.some(([x, y]) => x === a && y === b)) pairs.push([a, b]); };
  if (ws.length && ws.includes(wide)) { add(ws[0], wide); add(wide, ws[0]); }
  for (let i = 0; i + 1 < ws.length; i++) if (sigs.get(ws[i]) !== sigs.get(ws[i + 1])) { add(ws[i], ws[i + 1]); add(ws[i + 1], ws[i]); }
  return pairs;
}

// How long to wait for a page to go still, from the benchmark index of the
// machine (motion.js, Lighthouse's units). 500 ms with nothing added on a
// machine at 1600, Lighthouse's high-end desktop, or faster; longer on a
// slower or busier machine, up to 1.5 s. The watch for late content lasts
// 5 s on the same scale. No wait runs past the ceiling, 15 s.
export function settleTiming(index) {
  const scale = Math.min(3, Math.max(1, 1600 / index));
  return { index, scale: Math.round(scale * 100) / 100, window: Math.round(500 * scale), horizon: Math.round(5000 * scale), ceiling: 15000 };
}

// Until the page has added nothing for the settle window, and it is at
// least `until` ms after the load event; at most the ceiling (or until plus
// the window, if longer) from now.
async function waitStill(page, T, until = 0) {
  const deadline = Date.now() + Math.max(T.ceiling, until + T.window);
  for (;;) {
    const s = await page.evaluate(() => window.__ittenLate?.status() ?? null).catch(() => null);
    if (!s) return { still: null };
    if (s.sinceLoad !== null && s.sinceLoad >= until && s.still >= T.window) return { ...s, stillFor: s.still, still: true };
    if (Date.now() >= deadline) return { ...s, stillFor: s.still, still: false };
    const need = s.sinceLoad === null ? 100 : Math.max(until - s.sinceLoad, T.window - s.still);
    await page.waitForTimeout(Math.min(Math.max(need, 20), 250));
  }
}

// ---------------------------------------------------------- hairline render
// How a thin line actually lands on the pixels. The line's middle stretch is
// screenshotted and profiled across its thickness (median per row or
// column). A crisp line has a row at full colour; a blurred one is spread
// over two rows at part strength. Returns 'crisp', 'blurred' or null.
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
async function lineRender(page, L) {
  const span = Math.min(L.len - 16, 240);
  if (!(span >= 8)) return null;
  const pad = 3;
  const along = Math.round((L.axis === 'h' ? L.x : L.y) + (L.len - span) / 2);
  const across = Math.floor(L.axis === 'h' ? L.y : L.x) - pad;
  const thick = Math.ceil(L.t) + 2 * pad + 1;
  const clip = L.axis === 'h' ? { x: along, y: across, width: Math.round(span), height: thick } : { x: across, y: along, width: thick, height: Math.round(span) };
  if (clip.x < 0 || clip.y < 0) return null;
  let img;
  try { img = decodePng(await page.screenshot({ clip, fullPage: true })); } catch { return null; }
  const n = L.axis === 'h' ? img.height : img.width, m = L.axis === 'h' ? img.width : img.height;
  const prof = [];
  for (let i = 0; i < n; i++) {
    const ch = [[], [], []];
    for (let j = 0; j < m; j++) {
      const [x, y] = L.axis === 'h' ? [j, i] : [i, j];
      const o = (y * img.width + x) * img.channels;
      for (let c = 0; c < 3; c++) ch[c].push(img.data[o + c]);
    }
    prof.push(ch.map((a) => a.sort((p, q) => p - q)[a.length >> 1]));
  }
  const out = prof[0], inn = prof[n - 1];
  const a = L.color[3] ?? 1;
  const line = L.color.slice(0, 3).map((v, c) => v * a + out[c] * (1 - a));
  const span0 = dist(line, out);
  if (span0 < 40) return null; // too faint against its surroundings to judge
  let best = 0, ink = 0;
  for (let i = 1; i < n - 1; i++) {
    const cOut = Math.min(1, dist(prof[i], out) / span0);
    const dIn = dist(line, inn);
    const c = dIn > 40 ? Math.min(cOut, Math.min(1, dist(prof[i], inn) / dIn)) : cOut;
    best = Math.max(best, c); ink += c;
  }
  if (best >= 0.8) return 'crisp';
  return ink >= 0.4 ? 'blurred' : null;
}

// ------------------------------------------------------- breakpoint scan
// One page, loaded at the first width and resized across the range in
// 16 px steps, reading the breakpoint state (breakpointState) at each
// without measuring anything. A change between two steps is narrowed to
// the pixel by halving. Returns the state at each width asked for, and the
// breakpoints: each the first width of a new state. Two breakpoints less
// than 16 px apart can be seen as one.
export async function scanBreakpoints(page, from, to, ask, step = 16) {
  const seen = new Map();
  const at = async (w) => {
    if (!seen.has(w)) {
      await page.setViewportSize({ width: w, height: VIEW_H });
      seen.set(w, await page.evaluate(breakpointState));
    }
    return seen.get(w);
  };
  const grid = [];
  for (let w = from; w < to; w += step) grid.push(w);
  grid.push(to);
  for (const w of grid) await at(w);
  const breakpoints = [];
  for (let i = 0; i + 1 < grid.length; i++) {
    let lo = grid[i], hi = grid[i + 1];
    if ((await at(lo)) === (await at(hi))) continue;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if ((await at(mid)) === (await at(lo))) lo = mid; else hi = mid; }
    breakpoints.push(hi);
  }
  const sigs = new Map();
  for (const w of ask) sigs.set(w, await at(w));
  return { sigs, breakpoints };
}

// Quick mode measures the four default widths and, for every breakpoint
// between the first and the last, the width on each side of it: the last
// width of the old layout and the first of the new.
export function aroundBreakpoints(widths, breakpoints) {
  const lo = widths[0], hi = widths.at(-1);
  const add = breakpoints.flatMap((b) => [b - 1, b]).filter((w) => w >= lo && w <= hi);
  return [...new Set([...widths, ...add])].sort((a, b) => a - b);
}

// ---------------------------------------------------------------- workers
// How many jobs run at once unless --workers says: the CPU cores less two,
// left for the browsers' own processes and the system, and no more than one
// per GB of memory beyond the first 2 GB.
export function defaultWorkers(cores = cpus().length, mem = totalmem()) {
  return Math.max(1, Math.min(cores - 2, Math.floor(mem / 2 ** 30 - 2)));
}

// Runs work(job) for each index in `order`, at most n at once, each worker
// taking the next index as it comes free. Results land at the job's index.
async function pool(jobs, order, n, work) {
  const out = new Array(jobs.length);
  let next = 0;
  const run = async () => { while (next < order.length) { const i = order[next++]; out[i] = await work(jobs[i], i); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, order.length)) }, run));
  return out;
}

// --------------------------------------------------------------- the run
// A run has five phases (protocol/04-inspect.md, "How a run is scheduled"):
// 1. Alone: the CPU benchmark, the watch load (when the page goes still and
//    what it adds after) and the breakpoint scan. Every later load waits as
//    the first two say, so nothing runs beside them.
// 2. The jobs: each width of each pass (light, 200% text, 2x, each engine)
//    and each resize, every one a fresh load in a browser context of its
//    own, up to `workers` at once. A job measures and returns what it found;
//    it records nothing.
// 3. What the jobs found is recorded in one fixed order, the order a serial
//    run takes the passes in, so ids, first sightings and messages are the
//    same however many workers ran and however the jobs were sharded.
// 4. Crops: a finding is cropped at the pass it was first seen in (or got
//    worse in), on a page loaded again as that pass loaded it.
// 5. Alone again, on a quiet machine: motion and frame timing.
// With o.shard ({ i, n }) a run does phases 1 and 2 for every n-th job and
// writes shard.json; o.mergeFrom (shard directories) does phases 3 to 5.
// The server gave no answer, reset the connection, or answered with an
// error that may pass (5xx, 408, 425, 429): nothing can be judged now, and
// trying again may work. The run is refused and blocked; the command exits 75.
// A 429, or a 503 that names a time, is waited out first (patience.js).
export class Blocked extends Error {}
// The address answered with something that is no web page, such as JSON: what is drawn then is the browser's.
class NoPage extends Error {}
const TEMPORARY = (status) => status >= 500 || [408, 425, 429].includes(status);
// page.goto for the run's first load, with those failures as Blocked.
async function firstLoad(page, url, opts) {
  let res;
  try { res = await page.goto(url, opts); } catch (e) {
    const m = String(e.message || e).split('\n')[0];
    if (/net::ERR_|Timeout .* exceeded/.test(m)) throw new Blocked(`the page gave no answer (${(m.match(/net::ERR_[A-Z_]+/) || ['no response in time'])[0]})`);
    throw e;
  }
  if (res && TEMPORARY(res.status())) throw new Blocked(`the page answered HTTP ${res.status()}`);
  const type = await page.evaluate(() => document.contentType).catch(() => null);
  if (type && !/^(text\/html|application\/xhtml\+xml|image\/svg\+xml)$/.test(type)) throw new NoPage(`the address answered ${type}, not a web page`);
  return res;
}

export async function inspect(url, o = {}) {
  try { return await inspectRun(url, o); } catch (e) {
    if (!(e instanceof Blocked) && !(e instanceof NoPage)) throw e;
    const report = e instanceof NoPage ? refusedReport(url, `${e.message}; nothing was judged`) : { ...refusedReport(url, `temporarily blocked: ${e.message}; nothing was judged`), blocked: true };
    if (o.out && !o.shard) { mkdirSync(resolve(o.out), { recursive: true }); writeFileSync(join(resolve(o.out), 'report.json'), JSON.stringify(report, null, 2)); }
    return report;
  }
}

async function inspectRun(url, o = {}) {
  // Four widths by default, with the widths around each breakpoint between
  // them; the full sweep, 320 to 1920 px in 40 px steps, with full.
  // The fast tier: three widths, light, Chromium, layout, line and structure checks;
  // no breakpoint scan, resize, 200% text, 2x, other engines or motion.
  const fast = !!o.fast;
  // The passes a run makes (PASSES); o.passes runs only some, as the fast
  // tier does and as itten fix does to check a fix again.
  const passes = new Set(o.passes ?? (fast ? FAST_PASSES : PASSES));
  // Motion alone presses the page's own buttons, which on a running app may delete or send something.
  if (o.motion === false) passes.delete('motion');
  for (const p of passes) if (!PASSES.includes(p)) throw new Error(`no pass called "${p}" (${PASSES.join(', ')})`);
  // The full sweep measures every width quick mode does: its 40 px steps,
  // the default widths, and (below) the widths either side of each breakpoint.
  let widths = o.widths ?? (fast ? FAST_WIDTHS : o.full ? [...new Set([...FULL_WIDTHS, ...DEFAULT_WIDTHS])].sort((a, b) => a - b) : DEFAULT_WIDTHS);
  const around = passes.has('scan') && !o.widths && o.aroundBreakpoints !== false;
  const tier = fast ? 'fast' : o.passes ? 'passes' : o.widths ? 'widths' : o.full ? 'full' : 'quick';
  const keyWidths = o.keyWidths ?? [320, 768, 1440];
  const system = o.system ?? null;
  const outDir = o.out ? resolve(o.out) : null;
  const say = o.quiet ? () => {} : (m) => process.stderr.write(m + '\n');
  const log = (m) => { mark(String(m).trim()); say(m); };
  const workers = Math.max(1, Math.floor(o.workers ?? defaultWorkers()));
  const shard = o.shard ?? null;
  const merging = !!o.mergeFrom?.length;
  // o.watchdog: minutes without progress before the run stops (10; 0 for none).
  const started = new Date();
  // Until this run writes its report, report.json says it was refused: a run
  // that crashes, is stopped by the watchdog or is killed never leaves an
  // earlier run's report, or none, to be read as this one's.
  const refuse = (reason) => { if (outDir && !shard) writeFileSync(join(outDir, 'report.json'), JSON.stringify(refusedReport(url, reason, started), null, 2)); };
  const dog = (o.watchdog ?? 10) > 0 ? startWatchdog(o.watchdog ?? 10, undefined, (why) => refuse(`stopped by the watchdog: ${why}`)) : null;
  if (outDir) {
    rmSync(join(outDir, 'crops'), { recursive: true, force: true }); mkdirSync(join(outDir, 'crops'), { recursive: true });
    if (!shard) rmSync(join(outDir, 'report.html'), { force: true });
    refuse('the run stopped before it wrote its report');
  }
  const timings = readTimings(o.timings);
  const pageKey = timingKey(url);
  const took = [];
  const clock = { start: Date.now() };
  // When each phase began and ended, in ms from the start, and for the
  // phases that time things, how many other browser contexts were open.
  const phases = [];
  const phase = (name) => { const p = { name, start: Date.now() - clock.start, end: null }; phases.push(p); return (extra = {}) => Object.assign(p, { end: Date.now() - clock.start }, extra); };

  const { chromium } = await import('playwright');
  // The full Chromium build renders WebGL on the GPU where one is available;
  // the default headless shell falls back to software rendering, which can
  // slow animated pages to a few frames a minute.
  // launchArgs: Chromium's own switches, for tests (scripts/frozen-test.js
  // draws WebGL in software with --use-angle=swiftshader).
  const launchArgs = o.launchArgs ?? [];
  const browser = await chromium.launch({ channel: 'chromium', args: launchArgs }).catch(() => chromium.launch({ args: launchArgs }));
  // WebKit and Firefox, launched when a job first needs one.
  const others = new Map();
  const engineBrowser = (name) => {
    if (!others.has(name)) {
      others.set(name, import('playwright').then((pw) => pw[name].launch()).then((b) => ({ b }), (e) => {
        const m = String(e.message || e);
        const err = (m.match(/\[err\] (?!\*\*\*)(.+)/) || [])[1];
        return { error: /Executable doesn't exist/.test(m) ? `not installed (npx playwright install ${name})` : `the browser failed to start${err ? ` ("${err.trim()}")` : ''}` };
      }));
    }
    return others.get(name);
  };

  // Phase 1, alone. The benchmark has its own limit: a browser that cannot
  // run it cannot run anything, and the run stops with an error.
  // The timing lock is held while anything is timed: here until the watch
  // load ends, and again for the motion pass (inspector/lock.js).
  let unlock = o.lock === false ? () => {} : takeLock('benchmark', estimate(timings, pageKey, 'bench').s + (o.mergeFrom ? 0 : estimate(timings, pageKey, 'watch').s));
  // What the timing rule reads (inspector/timing.js): the 1-minute load
  // average before and after each timed phase, the CPU count and the WebGL
  // renderer. o.timingEnv ({ load: () => n, cpus }) stands in for the
  // machine's, for tests.
  const tenv = { cpus: o.timingEnv?.cpus ?? cpus().length, now: o.timingEnv?.load ?? (() => loadavg()[0]), renderer: null };
  const loads = { benchmark: { before: tenv.now(), after: null }, motion: { before: null, after: null } };
  let t0 = Date.now();
  const benchDone = phase('benchmark');
  const bench = await within(TIMEOUTS.check * 1000, 'opening the benchmark page', () => browser.newPage());
  // With slowTo (for testing), Chromium's CPU is slowed to that benchmark
  // index, as the frame-timing pass slows it to the reference device, and
  // every page of the sweep runs at that rate: the inspector waits as it
  // would on a machine that slow.
  let slowed = null;
  if (o.slowTo) {
    const cdp = await bench.context().newCDPSession(bench);
    slowed = await calibrate(bench, cdp, o.slowTo);
  }
  const T = settleTiming(slowed ? slowed.slowedIndex : await within(TIMEOUTS.check * 1000, 'the benchmark', async () => Math.max(await bench.evaluate(benchmarkIndex), await bench.evaluate(benchmarkIndex))).catch((e) => { unlock(); throw e; }));
  tenv.renderer = await bench.evaluate(webglRenderer).catch(() => null);
  await bench.close();
  benchDone({ others: browser.contexts().length });
  took.push(['bench', (Date.now() - t0) / 1000]);
  const slow = async (page) => {
    if (!slowed || slowed.rate <= 1 || page.context().browser()?.browserType().name() !== 'chromium') return;
    await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slowed.rate });
  };
  log(`Settle: benchmark index ${T.index}${slowed ? ` (slowed ${slowed.rate}x from ${slowed.index})` : ''}, still for ${T.window} ms, late content watched for ${(T.horizon / 1000).toFixed(1)} s, ceiling ${T.ceiling / 1000} s`);
  // The limits on each step, in ms: TIMEOUTS scaled to this machine, or as
  // o.timeouts sets them (in seconds, not scaled).
  const TO = Object.fromEntries(Object.keys(TIMEOUTS).map((k) => [k, o.timeouts?.[k] != null ? o.timeouts[k] * 1000 : TIMEOUTS[k] * 1000 * T.scale]));
  dog?.atLeast(Math.max(...Object.values(TO)) + 60000);
  const closeQuietly = (c) => (c ? within(TO.close, 'closing the browser context', () => c.close()).catch(() => {}) : null);

  // A browser context for one job. Requests that fail or answer 400 or more
  // are noted where `failed` is given (the Chromium passes at 100% and 200%
  // text): a page that catches the failure and shows a message raises no
  // page error, so without this the report would measure the error state as
  // the page.
  // The server's health (0.5). firstOk and firstFailed are what the first
  // load, the watch load, was sent and was not. A job's request is the
  // server's failure when the first load did not fail it too and it got no
  // response, a reset, a 5xx, or a 4xx on something the first load was
  // sent: the page's own missing file fails on every load and is the page's.
  const firstOk = new Set(), firstFailed = new Set();
  // What was not measured because the app turned it away, and the one patience of the run.
  const turned = [], care = o.patience ?? patience({ say: (m) => log(`  ${m}`) });
  const share = shared(url);
  const isPhone = (pass) => !pass.resize && pass.w < PHONE_WIDTH;
  const newContext = async (b, { dpr = 1, width, failed = null, init = [], stop = 0, health = null, okUrls = null, fixed = false, phone = false, timed = false } = {}) => {
    const touch = phone ? { hasTouch: true, ...(b.browserType().name() === 'firefox' ? {} : { isMobile: true }) } : {};
    const c = await b.newContext({ ...NO_WORKER, viewport: { width, height: VIEW_H }, deviceScaleFactor: dpr, colorScheme: 'light', ...touch });
    watch(c);
    if (o.getOnly) {
      await readOnly(c);
      share.take(c);
      // What is timed comes from the app itself.
      if (!timed) await share.give(c);
    }
    const refused = (r) => o.getOnly && !READS.test(r.method());
    for (const s of init) await c.addInitScript(s);
    // A frame-clock context (fixedFramesInit) is stepped by hand and watches nothing.
    if (fixed) { await c.addInitScript(fixedFramesInit, 1); return c; }
    if (o.freeze !== false) await c.addInitScript(frameInit, stop);
    await c.addInitScript(lateInit, T.window);
    if (health || okUrls) {
      // answered: the server sent the page itself (the top frame's document).
      c.on('response', (r) => { if (health && r.status() < 400 && r.request().isNavigationRequest()) { try { if (!r.frame().parentFrame()) health.answered = true; } catch { /* no frame: a worker's request */ } } });
      c.on('response', (r) => { if (r.status() >= 400) { if (health && !health.has(r.url())) health.set(r.url(), { url: r.url(), method: r.request().method(), type: r.request().resourceType(), why: `HTTP ${r.status()}`, status: r.status() }); } else okUrls?.add(r.url()); });
      c.on('requestfailed', (r) => { const why = r.failure()?.errorText || 'failed'; if (health && !refused(r) && !/ERR_ABORTED/.test(why) && !health.has(r.url())) health.set(r.url(), { url: r.url(), method: r.method(), type: r.resourceType(), why, status: null }); });
    }
    if (failed) {
      const fail = (u, method, type, why) => { if (!failed.has(u)) failed.set(u, { url: u, method, type, why }); };
      // A dev server that is still building turns a script away and serves it a moment later under a new ?v=: what came after all did not fail.
      const came = (u, type) => { if (type === 'script' || type === 'stylesheet') for (const [k, f] of failed) if (f.type === type && f.url.split('?')[0] === u.split('?')[0]) failed.delete(k); };
      c.on('response', (r) => { const q = r.request(); if (r.status() >= 400) fail(r.url(), q.method(), q.resourceType(), `HTTP ${r.status()}`); else came(r.url(), q.resourceType()); });
      c.on('requestfailed', (r) => { const why = r.failure()?.errorText || 'failed'; if (!refused(r) && !/ERR_ABORTED/.test(why)) fail(r.url(), r.method(), r.resourceType(), why); });
    }
    return c;
  };
  let watched = { networkIdle: null, waited: null, still: null, quietAt: null, watched: 0, late: [], until: 0 };
  // A fresh page loaded as a pass loads it: at its width, or at the first
  // width of a resize; with the browser's text size doubled for the 200%
  // pass. A reader who opens the page at that size gets this layout.
  const openPass = async (ctx, pass, errors = null) => {
    const page = await ctx.newPage();
    await slow(page);
    await page.setViewportSize({ width: pass.resize ? pass.resize[0] : pass.w, height: VIEW_H });
    if (errors) page.on('pageerror', (e) => errors.push(String(e.message || e)));
    if (pass.text === 200) await (await page.context().newCDPSession(page)).send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
    await load(page, url, o, T, watched.until);
    return page;
  };
  // A measurement taken while the page added elements is taken again once
  // it has been still for the settle window, up to three times.
  const measured = async (page, fn, r) => {
    for (let i = 0; ; i++) {
      const m = await page.evaluate(() => performance.now());
      const res = await fn();
      const changed = await page.evaluate((x) => (window.__ittenLate?.lastAdd ?? 0) > x, m).catch(() => false);
      if (!changed || i === 2) return res;
      r.remeasured++;
      await waitStill(page, T);
    }
  };
  const runPass = async (page, pass, extra, r) => {
    if (page.viewportSize()?.width !== pass.w) await page.setViewportSize({ width: pass.w, height: VIEW_H });
    await page.evaluate(() => scrollTo(0, 0));
    await settle(page);
    await waitStill(page, T, watched.until);
    return measured(page, () => page.evaluate(collect, { checks: pass.checks, system, dpr: pass.dpr, identifier: IDENTIFIER, ...extra }), r);
  };
  // What a job keeps of a finding, judged on its own page: how a thin line
  // was actually drawn, and where each element of a table or list stands in
  // the document, so a note that groups them lists them in reading order
  // (group.js).
  const keep = async (page, r, raws, pass) => {
    for (const raw of raws) if (raw.check === 'hairline-subpixel') await judgeHairline(page, raw, pass);
    const els = raws.flatMap((raw) => raw.elements.filter((e) => e.order === undefined && container(e.sel)));
    if (els.length) {
      const order = await page.evaluate((sels) => {
        const idx = new Map();
        let n = 0;
        for (const el of document.querySelectorAll('*')) idx.set(el, n++);
        return sels.map((s) => { try { const el = document.querySelector(s); return el ? idx.get(el) : null; } catch { return null; } });
      }, els.map((e) => e.sel)).catch(() => els.map(() => null));
      els.forEach((e, i) => { e.order = order[i]; });
    }
    for (const raw of raws) r.events.push([raw, pass]);
  };

  // Thin lines off the device-pixel grid: measure how this engine drew them.
  // Engines snap most borders to whole device pixels, and then the finding is
  // information. It is a warning in any engine where a sampled line is drawn
  // blurred across two pixels, as Chromium and WebKit both do for a line
  // moved by a fractional transform.
  const judgeHairline = async (page, raw, pass) => {
    const engine = pass.engine || 'chromium';
    const res = [];
    for (const L of (raw.lines || []).slice(0, 3)) res.push(await lineRender(page, { ...L }));
    const crisp = res.filter((x) => x === 'crisp').length, blurred = res.filter((x) => x === 'blurred').length;
    raw.render = { engine, crisp, blurred };
    raw.severity = blurred ? 'warning' : 'info';
  };

  // The page loaded again with a frame clock, at this pass's width, and its
  // contrast findings judged across FRAMES.count frames in each scheme.
  const acrossFrames = async (page, pass, states) => {
    const ctx = await newContext(page.context().browser(), { dpr: pass.dpr ?? 1, width: pass.w, fixed: true, phone: isPhone(pass) });
    try {
      const p2 = await ctx.newPage();
      await slow(p2);
      await p2.setViewportSize({ width: pass.w, height: VIEW_H });
      await load(p2, url, o, null);
      await contrastAcrossFrames(p2, states, TO.frame);
    } finally { await closeQuietly(ctx); }   // also when a step was abandoned: its page is still inside a callback
  };

  // What each kind of job does once its page is loaded. r collects the
  // findings (r.events) and the values judged across the sweep (r.data).
  const BODY = {
    async light(page, pass, r) {
      const w = pass.w, last = w === keyWidths.at(-1);
      const res = await within(TO.check, 'the layout checks', () => runPass(page, pass, { recordSizes: last }, r));
      const d = res.data;
      r.data = { textSizes: last ? d.textSizes : null, counts: res.counts, fontSizes: d.fontSizes, spacing: d.spacing, radii: d.radii, graphicFontSizes: d.graphicFontSizes, spacingObs: d.spacingObs, spacingText: d.spacingText, typeObs: d.typeObs, labels: d.labels, texts: d.texts };
      await within(TO.check, 'keeping the findings', () => keep(page, r, res.issues, pass));
      const ty = await within(TO.check, 'the line checks', () => measured(page, () => page.evaluate(typography, { checks: TYPO, system, identifier: IDENTIFIER }), r));
      await within(TO.check, 'keeping the line findings', () => keep(page, r, ty.issues, pass));
      const st = await within(TO.check, 'the structure checks', () => measured(page, () => page.evaluate(structure, { checks: STRUCT, system }), r));
      await within(TO.check, 'keeping the structure findings', () => keep(page, r, st.issues, pass));
      const ct = await within(TO.check, 'the text and image checks', () => measured(page, () => page.evaluate(content, { checks: CONTENT, system, placeholders: PLACEHOLDERS, patterns: WRITING }), r));
      await within(TO.check, 'keeping the text and image findings', () => keep(page, r, ct.issues, pass));
      // Two screenshots a Tab stop: at the key widths only, as contrast is.
      const fv = keyWidths.includes(w) ? await within(TO.check, 'the focus check', () => focusIssues(page)) : { issues: [], tally: null };
      await within(TO.check, 'keeping the focus findings', () => keep(page, r, fv.issues, pass));
      let n = res.issues.length + ty.issues.length + st.issues.length + ct.issues.length + fv.issues.length;
      // Contrast and fonts at the key widths, light and then dark, on the
      // same load: a reader switching the scheme does not reload.
      if (passes.has('contrast') && keyWidths.includes(w)) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('DOM.enable');
        await (o.getOnly ? share.styles(cdp) : cdp.send('CSS.enable'));
        const states = [];
        for (const scheme of ['light', 'dark']) await within(TO.check, `contrast and fonts in ${scheme}`, async () => {
          await page.emulateMedia({ colorScheme: scheme });
          const sp = { w, mode: scheme, ...(scheme === 'dark' ? { scheme } : {}), label: `${w} px, ${scheme}`, dpr: 1, checks: [] };
          const cr = await runPass(page, sp, { contrast: true, fonts: true }, r);
          await keep(page, r, cr.issues, sp);
          await keep(page, r, await fontIssues(cdp, page, cr, system, r.fonts), sp);
          r.fontGroups = Math.max(r.fontGroups, new Set(cr.data.fontReps.map((x) => x.group)).size);
          states.push({ sp, cr, ci: await contrastIssues(page, cr, r.coverage, { freeze: o.freeze }) });
          if (scheme === 'light') {
            const oy = await page.evaluate(typography, { checks: ['optical-margin'], system, identifier: IDENTIFIER });
            await keep(page, r, await opticalIssues(page, oy.optical), sp);
          }
        });
        await page.emulateMedia({ colorScheme: 'light' });
        await cdp.detach().catch(() => {});
        // Where the page draws, contrast is judged across a fixed set of
        // frames, the same set every run (contrastAcrossFrames). If that
        // pass cannot run, the two-frame result stands and says why.
        if (o.freeze !== false && o.fixedFrames !== false && states.some((st) => st.ci.drawing?.tiles)) {
          try { await within(TO.check, 'contrast across fixed frames', () => acrossFrames(page, pass, states)); }
          catch (e) {
            for (const st of states) if (st.ci.drawing) st.ci.drawing.frames = { failed: String(e.message || e).split('\n')[0] };
            // Out of time: this step is abandoned and said so (info, and the run is partial); the rest of the width goes on.
            if (e instanceof StepTimeout) r.abandoned.push({ step: 'contrast across fixed frames', why: e.step, ms: e.ms });
          }
        }
        for (const { sp, ci } of states) {
          if (ci.drawing?.tiles) (r.drawing ??= []).push({ at: sp.label, ...ci.drawing });
          await keep(page, r, ci, sp);
        }
      }
      const t = fv.tally;
      // Stops that pass are not findings; the log says how many met 2.4.13.
      const focus = t?.judged ? `, focus: ${t.meets} of ${plural(t.judged, 'stop')} meet WCAG 2.4.13${t.browser ? ` (${t.browser} the browser's own ring, not judged)` : ''}` : '';
      r.log = `  ${pass.label}: ${plural(n, 'finding')}${passes.has('contrast') && keyWidths.includes(w) ? ', contrast and fonts in light and dark' : ''}${focus}`;
    },
    async text200(page, pass, r) {
      const last = pass.w === keyWidths.at(-1);
      const res = await within(TO.check, 'the layout checks', () => runPass(page, pass, { recordSizes: last, spacingObs: true }, r));
      r.data = { textSizes: last ? res.data.textSizes : null, spacingObs: res.data.spacingObs, spacingText: res.data.spacingText };
      await within(TO.check, 'keeping the findings', () => keep(page, r, res.issues, pass));
      r.log = `  ${pass.label}: ${plural(res.issues.length, 'finding')}`;
    },
    async layout(page, pass, r) {
      const res = await within(TO.check, pass.dpr === 2 ? 'the hairline check' : 'the layout checks', () => runPass(page, pass, {}, r));
      await within(TO.check, 'keeping the findings', () => keep(page, r, res.issues, pass));
      let n = res.issues.length;
      // Of the line checks, line-start runs in every engine: each breaks
      // lines its own way, and a separator that begins a line in one may
      // not in another.
      if (pass.engine && !pass.resize) {
        const ty = await within(TO.check, 'the line checks', () => measured(page, () => page.evaluate(typography, { checks: ['line-start'], system, identifier: IDENTIFIER }), r));
        await within(TO.check, 'keeping the line findings', () => keep(page, r, ty.issues, pass));
        n += ty.issues.length;
      }
      if (!pass.resize) r.log = `  ${pass.label}: ${plural(n, 'finding')}`;
    },
  };

  // One job: a context of its own, a fresh load, the checks, the context
  // closed. A step that times out ends the job; what it found before that
  // is kept, and the timeout is recorded with the job's width and step.
  const runJob = async (job) => {
    const { pass } = job;
    const r = { events: [], data: null, timedOut: null, abandoned: [], errors: [], failed: [], remeasured: 0, coverage: { contrastSamples: 0, contrastSkipped: 0 }, fonts: new Map(), fontGroups: 0, log: null, s: 0 };
    let b = browser;
    if (pass.engine) {
      const e = await engineBrowser(pass.engine);
      if (e.error) return { ...r, skipped: e.error, fonts: [] };
      b = e.b;
    }
    const failed = job.chromiumText ? new Map() : null;
    const health = new Map();
    let ctx = null;
    const start = Date.now();
    try {
      await within(TO.width, 'the width as a whole', async () => {
        ctx = await within(TO.close, 'opening a browser context', () => newContext(b, { dpr: pass.dpr, width: pass.resize ? pass.resize[0] : pass.w, failed, health, phone: isPhone(pass) }));
        // A load that fails, or runs out of its limit before the server has
        // answered for the page, is the server's failure: the job is run again
        // once, then dropped (runHealthy). A load that runs out after the page
        // was answered is the page's own (a script that holds the main thread):
        // a timed-out error, as any step past its limit is.
        const page = await within(TO.load, 'loading the page', () => openPass(ctx, pass, job.kind.startsWith('light') ? r.errors : null)).catch((e) => {
          if (e instanceof StepTimeout && (health.answered || o.health === false)) throw e;
          if (e instanceof StepTimeout) r.loadFailed = `the page load did not finish within ${Math.round(e.ms / 1000)} s`;
          else if (pass.engine || o.health === false) throw e;
          else r.loadFailed = String(e.message || e).split('\n')[0];
          return null;
        });
        if (page) await BODY[job.body](page, pass, r);
      });
    } catch (e) {
      if (e instanceof StepTimeout) {
        r.timedOut = { step: e.step, ms: e.ms };
        log(`  ${pass.label}: timed out in ${e.step} after ${Math.round(e.ms / 1000)} s; the context is closed and the sweep goes on`);
      } else if (pass.engine) r.failedEngine = String(e.message || e).split('\n')[0];
      else throw e;
    } finally { await closeQuietly(ctx); }
    r.s = (Date.now() - start) / 1000;
    if (r.log) log(`${r.log}, ${r.s.toFixed(1)} s`);
    r.failed = failed ? [...failed.values()] : [];
    r.requests = [...health.values()];
    r.fonts = [...r.fonts.entries()];
    return r;
  };
  const serverFaults = (r) => [
    ...(r.loadFailed ? [{ url, method: 'GET', type: 'document', why: r.loadFailed }] : []),
    ...(r.requests ?? []).filter((q) => !firstFailed.has(q.url) && (q.status === null || q.status >= 500 || firstOk.has(q.url))).map(({ status, ...q }) => q),
  ];
  // A job the server failed is run again once. A second run that the server
  // serves is used, and the report names the first one's failed requests. A
  // job that fails again is dropped: nothing it measured is kept.
  const nothing = { events: [], data: null, timedOut: null, abandoned: [], errors: [], failed: [], requests: [], remeasured: 0, coverage: { contrastSamples: 0, contrastSkipped: 0 }, fonts: [], fontGroups: 0, log: null, s: 0 };
  const runHealthy = async (job) => {
    try { return await healthy(job); } catch (e) {
      if (!(e instanceof TurnedAway)) throw e;
      log(`  ${job.pass.label}: ${e.message}; nothing of it is kept`);
      return { ...nothing, turnedAway: e.status };
    }
  };
  const healthy = async (job) => {
    const first = await care.whole(url, () => runJob(job));
    if (first.skipped || o.health === false) return first;
    const bad = serverFaults(first);
    if (!bad.length) return first;
    log(`  ${job.pass.label}: ${plural(bad.length, 'request')} failed that the first load was sent (${bad[0].why}); run again`);
    const again = await care.whole(url, () => runJob(job));
    const still = serverFaults(again);
    if (!still.length) return { ...again, s: first.s + again.s, retried: { failed: bad } };
    log(`  ${job.pass.label}: failed again; the job is dropped`);
    return { ...nothing, s: first.s + again.s, dropped: { failed: still } };
  };

  try {
    // ------------------------------------------- phases 1 and 2: measure
    let plan, results, shards = null;
    if (merging) {
      unlock();
      ({ plan, results, shards, watched } = readShards(o.mergeFrom, url));
      // Each shard watched the page load itself: its measurements, and the
      // highest load any of them saw.
      const ws = shards.map((x) => x.watched).filter(Boolean);
      watched = { ...watched, values: ws.flatMap((w) => w.values ?? []) };
      for (const k of ['before', 'after']) { const v = ws.map((w) => w.load?.[k]).filter((x) => typeof x === 'number'); loads.benchmark[k] = v.length ? Math.max(...v) : null; }
      widths = plan.widths;
      log(`Merging ${plural(shards.length, 'shard')}: ${plural(plan.jobs.length, 'job')}`);
    } else {
      // The watch load: when the page goes still, and what it adds after.
      log(`Loading ${url}`);
      t0 = Date.now();
      const watchDone = phase('watch load');
      let wctx = null;
      const watchFailed = new Map();
      try {
        watched = await care.whole(url, () => within(TO.load + T.horizon + T.ceiling, 'the watch load', async () => {
          watchFailed.clear();
          firstOk.clear();
          wctx = await newContext(browser, { width: widths[0], failed: watchFailed, okUrls: firstOk, timed: true });
          const wpage = await wctx.newPage();
          await slow(wpage);
          return watchLoad(wpage, url, o, T);
        }));
      } catch (e) {
        if (e instanceof TurnedAway) throw new Blocked(e.message);
        if (!(e instanceof StepTimeout)) throw e;
        watched.timedOut = { step: e.step, ms: e.ms };
        log(`  ${widths[0]} px, the watch load: timed out after ${Math.round(e.ms / 1000)} s; the sweep goes on`);
      } finally { await closeQuietly(wctx); }
      watched.failed = [...watchFailed.values()];
      for (const f of watched.failed) firstFailed.add(f.url);
      // What the watch load timed, per finding it can raise. Where it timed
      // anything and the machine allows a verdict, it is run twice more: a
      // timing finding counts on three measurements (inspector/timing.js).
      const timedBy = (w) => ({ late: w.late?.length ? Math.max(...w.late.map((e) => e.t)) : null, 'never-still': w.still === false ? w.watched : null, busy: w.networkIdle === false ? 1 : null });
      watched.values = [timedBy(watched)];
      if (!watched.timedOut && Object.values(watched.values[0]).some((v) => v !== null) && !environmentCauses({ cpus: tenv.cpus, load: { before: loads.benchmark.before, after: tenv.now() }, renderer: tenv.renderer }).length) {
        for (let k = 1; k < RUNS; k++) {
          let c = null;
          try {
            watched.values.push(timedBy(await care.whole(url, () => within(TO.load + T.horizon + T.ceiling, 'the watch load, again', async () => {
              c = await newContext(browser, { width: widths[0], timed: true });
              const wpage = await c.newPage();
              await slow(wpage);
              return watchLoad(wpage, url, o, T);
            }))));
          } catch (e) {
            if (!(e instanceof StepTimeout) && !(e instanceof Blocked) && !(e instanceof TurnedAway)) throw e;
            // The server failed a repeat: the findings it would have judged are info (fewer than three
            // measurements), and the run says so and is partial, so it cannot pass as complete.
            if (!(e instanceof StepTimeout)) watched.repeatBlocked = e.message;
            break;
          } finally { await closeQuietly(c); }
        }
        log(`  the watch load timed something: measured ${watched.values.length} times`);
      }
      loads.benchmark.after = tenv.now();
      watched.load = loads.benchmark;
      watchDone();
      unlock();
      took.push(['watch', (Date.now() - t0) / 1000]);
      log(`  watched ${(watched.watched / 1000).toFixed(1)} s: ${watched.still === false ? 'never still' : `still at ${((watched.quietAt ?? 0) / 1000).toFixed(1)} s`}${watched.late.length ? `, ${plural(watched.late.length, 'element')} added after, the last at ${(watched.until / 1000).toFixed(1)} s` : ''}`);

      // The breakpoint scan, for the resize pairs and the widths around each
      // breakpoint (quick mode and the full sweep).
      t0 = Date.now();
      const scanDone = phase('breakpoint scan');
      let scan = { sigs: new Map(), breakpoints: [], timedOut: null };
      const engineWidths0 = o.engineWidths ?? (o.full ? widths : DEFAULT_WIDTHS);
      let sctx = null;
      if (passes.has('scan') || passes.has('resize')) try {
        scan = await care.whole(url, () => within(TO.load + TO.check, 'the breakpoint scan', async () => {
          sctx = await newContext(browser, { width: widths[0] });
          const page = await openPass(sctx, { w: widths[0] });
          const ask = [...new Set([...widths, ...engineWidths0])].sort((a, b) => a - b);
          const s = await scanBreakpoints(page, widths[0], widths.at(-1), ask);
          if (around) for (const w of aroundBreakpoints(widths, s.breakpoints)) if (!s.sigs.has(w)) { await page.setViewportSize({ width: w, height: VIEW_H }); s.sigs.set(w, await page.evaluate(breakpointState)); }
          return s;
        }));
      } catch (e) {
        if (e instanceof TurnedAway) { scan.turnedAway = e.status; log(`  the breakpoint scan: ${e.message}`); } else if (!(e instanceof StepTimeout)) throw e;
        else {
          scan.timedOut = { step: e.step, ms: e.ms };
          log(`  the breakpoint scan timed out after ${Math.round(e.ms / 1000)} s; no resize pass, and no widths added around breakpoints`);
        }
      } finally { await closeQuietly(sctx); }
      scanDone();
      took.push(['scan', (Date.now() - t0) / 1000]);
      const added = around ? aroundBreakpoints(widths, scan.breakpoints).filter((w) => !widths.includes(w)) : [];
      widths = [...widths, ...added].sort((a, b) => a - b);
      const engineWidths = [...new Set([...engineWidths0, ...added])].sort((a, b) => a - b);
      log(`  breakpoints: ${scan.breakpoints.length ? scan.breakpoints.map((b) => b + ' px').join(', ') : 'none'}${added.length ? `; widths added: ${added.join(', ')} px` : ''}`);
      const engineNames = passes.has('engines') ? o.engines ?? ['webkit', 'firefox'] : [];
      plan = makePlan(widths, keyWidths, engineNames.length ? engineWidths : [], engineNames, scan, added, passes);

      // The plan line: what will run, on how many workers, and how long it
      // should take, from the times recorded on earlier runs.
      const mine = shard ? plan.jobs.filter((j) => j.i % shard.n === shard.i - 1) : plan.jobs;
      const est = new Map(mine.map((j) => [j.i, estimate(timings, pageKey, j.kind)]));
      const order = [...mine].sort((a, b) => est.get(b.i).s - est.get(a.i).s || a.i - b.i).map((j) => j.i);
      const span = makespan(order.map((i) => est.get(i).s), workers);
      const crops = estimate(timings, pageKey, 'crop').s * 6;
      const motionEst = estimate(timings, pageKey, 'motion');
      const from = [...est.values()].every((e) => e.from === 'guess') ? 'guesses (no run recorded yet)' : `times recorded on earlier runs${[...est.values()].some((e) => e.from === 'page') ? ' of this page' : ''}`;
      log(`Plan: ${shard ? `shard ${shard.i}/${shard.n}, ${mine.length} of ${plan.jobs.length} jobs` : plural(plan.jobs.length, 'job')} on ${plural(Math.min(workers, mine.length), 'worker')}, about ${duration(span)}${shard ? '' : `; then crops, about ${duration(crops / Math.min(workers, 6))}, and motion and frame timing alone, about ${duration(motionEst.s)}`}. Estimates from ${from}.`);
      log(`  jobs: ${countKinds(mine)}`);
      t0 = Date.now();
      const jobsDone = phase('jobs');
      results = await pool(plan.jobs, order, workers, runHealthy);
      jobsDone();
      clock.jobs = (Date.now() - t0) / 1000;
      for (const j of mine) if (results[j.i] && !results[j.i].skipped) took.push([j.kind, results[j.i].s]);
      log(`  jobs done in ${duration(clock.jobs)} (estimated ${duration(span)})`);
      if (shard) {
        const file = join(outDir ?? resolve('.'), 'shard.json');
        mkdirSync(dirname(file), { recursive: true });
        const browsers = {};
        for (const [n, p] of others) { const e = await p; if (e.b) browsers[n] = e.b.version(); }
        writeFileSync(file, JSON.stringify({ tool: 'itten-inspector', version: VERSION, url, shard, plan, watched, T, browsers, results: Object.fromEntries(mine.map((j) => [j.i, results[j.i]])) }));
        log(`Shard ${shard.i}/${shard.n} written to ${file}. Merge the shards with --merge.`);
        return { shard, file, jobs: mine.length };
      }
    }

    // --------------------------------------- phase 3: record, in order
    const issues = new Map();
    const distinct = { fontSizes: {}, spacing: {}, radii: {}, insideGraphics: {}, perWidth: [] };
    const coverage = { graphics: 0, ignored: 0, elements: 0, text: 0, relativeSpacing: 0, contrastSamples: 0, contrastSkipped: 0, fontGroups: 0 };
    const renderedFonts = new Map();
    const drawing = [];
    const sizes = {};
    const obs = { spacing: new Map(), spacing2: new Map(), grown: new Map(), sizes: new Map(), type: new Map(), labels: new Map(), texts: new Map() };
    const failed = new Map();
    const consoleErrors = [];
    const cropQueue = [];
    let idCount = 0, remeasured = 0;
    const W = shards ? shards[0].T.window : T.window;
    const nextId = () => `i${String(++idCount).padStart(3, '0')}`;

    // A finding a job kept, added to the report: a new one, or a sighting of
    // one already there. Asks for a crop where it is new, more severe than
    // before, or first seen in another engine.
    const record = (raw, pass) => {
      const k = raw.check + '|' + raw.key;
      let it = issues.get(k);
      const isNew = !it;
      if (!it) {
        it = { id: nextId(), fingerprint: k, check: raw.check, severity: raw.severity, message: raw.message, count: raw.count, elements: [], seen: {}, crops: [], first: pass.label };
        const m = measuredFields(it); if (m) it.measured = m;
        issues.set(k, it);
      }
      if (raw.movingBackground) it.movingBackground = true;
      if (raw.frames && !it.frames) it.frames = raw.frames;
      if (raw.counted && !it.counted) it.counted = raw.counted;
      const upgrade = !isNew && SEVERITY.indexOf(raw.severity) < SEVERITY.indexOf(it.severity);
      // The words broken at this pass, for the message (brokenWordMessage).
      if (raw.broken) {
        const at = pass.label.replace(/, light$/, '').replace(/, 200% text$/, ' at 200% text').replace(/, (WebKit|Firefox)$/, ' in $1');
        (it.broken ??= []).push({ at, ...raw.broken });
      }
      if (upgrade) { it.severity = raw.severity; it.message = raw.message; it.first = pass.label; }
      if (raw.render) {
        it.render ??= {};
        const rr = (it.render[raw.render.engine] ??= { crisp: 0, blurred: 0 });
        rr.crisp += raw.render.crisp; rr.blurred += raw.render.blurred;
      }
      it.count = Math.max(it.count, raw.count);
      for (const el of raw.elements) if (it.elements.length < 8 && !it.elements.some((x) => x.sel === el.sel)) it.elements.push(el);
      (it.seen[pass.mode] ??= []).push(pass.resize ? `${pass.resize[0]}→${pass.resize[1]}` : pass.w);
      if (pass.resize) {
        if (isNew) it.message = `After resize from ${pass.resize[0]} to ${pass.resize[1]} px: ${raw.message}`;
        (it.resize ??= []).push({ from: pass.resize[0], to: pass.resize[1], engine: pass.engine || 'chromium' });
      }
      let wantCrop = (isNew || upgrade || (pass.engine && pass.engine !== 'chromium' && !it.crops.some((c) => c.engine === pass.engine) && !cropQueue.some((q) => q.it === it && q.pass.engine === pass.engine))) && raw.severity !== 'info';
      // A crop where none of the finding's elements is in view is blank (TodoMVC's sidebar, at left: -300px below
      // 899 px, was cropped at 320 px): it waits for a sighting at the same severity where one is.
      const seenInView = elementsInView(raw.elements, pass.w);
      if (wantCrop && !seenInView) { it.cropWaits = true; wantCrop = false; }
      else if (!wantCrop && it.cropWaits && seenInView && raw.severity === it.severity && raw.severity !== 'info') wantCrop = true;
      if (wantCrop) { delete it.cropWaits; const q = { it, pass, raw }; cropQueue.push(q); return q; }
      return null;
    };
    // A finding judged across the sweep: seen at a list of widths. Its
    // elements are found, and it is cropped, on a page loaded as `at` says.
    const addFinding = (f, at) => {
      const w = f.widths[0], mode = f.mode || 'light';
      const it = { id: nextId(), fingerprint: f.check + '|' + f.key, check: f.check, severity: f.severity, message: f.message, count: f.count, elements: f.elements.slice(0, 8).map((e) => ({ ...e, rect: [0, 0, 0, 0] })), seen: { [mode]: f.widths }, crops: [], first: `${w} px, ${mode}`, ...(f.resources ? { resources: f.resources } : {}) };
      const m = measuredFields(it); if (m) it.measured = m;
      if (f.movingBackground) it.movingBackground = true;
      if (f.frames) it.frames = f.frames;
      if (f.scale) it.scale = f.scale;
      issues.set(it.fingerprint, it);
      cropQueue.push({ it, pass: { ...at, w, label: it.first }, find: true });
    };
    // A step that timed out: an error finding naming the width, the pass and
    // the step. Nothing after that step was measured at that width in that pass.
    // A resize is seen as its pair of widths ("768→320"), as its findings are.
    const timedOut = (mode, w, e, label, resize = null) => {
      const at = resize ? `${resize[0]}→${resize[1]}` : w;
      const fingerprint = `timed-out|${mode}|${at}|${e.step}`;
      if (!issues.has(fingerprint)) {
        issues.set(fingerprint, { id: nextId(), fingerprint, check: 'timed-out', severity: 'error', count: 1, elements: [], seen: { [mode]: [at] }, crops: [], first: label,
          message: `${e.step[0].toUpperCase() + e.step.slice(1)} did not finish within ${Math.round(e.ms / 1000)} s (${label}). The inspector closed the browser context and went on to the next width, so nothing after that step was measured there. A page that blocks its main thread does this, and so does a renderer or a browser that stops answering. Inspect again: if the same step times out at the same width, the page is the cause.` });
      }
    };
    // A step that ran out of its own limit and was abandoned, where the rest
    // of the width was still measured: info, and the run is partial.
    const abandoned = (mode, w, a, label) => {
      const fingerprint = `timed-out|${mode}|${w}|${a.step}`;
      if (issues.has(fingerprint)) return;
      const frame = a.why === FRAME_STEP;
      issues.set(fingerprint, { id: nextId(), fingerprint, check: 'timed-out', severity: 'info', count: 1, elements: [], seen: { [mode]: [w] }, crops: [], first: label, abandoned: { step: a.step, limit: Math.round(a.ms / 1000) },
        message: `${a.step[0].toUpperCase() + a.step.slice(1)} was abandoned (${label}): ${frame ? `a frame callback of the page did not return within ${Math.round(a.ms / 1000)} s. On the frame clock performance.now() and Date.now() do not move within a frame, so a callback that waits on them never ends` : `it did not finish within ${Math.round(a.ms / 1000)} s`}. Contrast over the moving background keeps its two-frame result there, which can differ between runs; everything else at that width was measured.` });
    };
    const jobsOf = (kind) => plan.jobs.filter((j) => j.kind === kind || (kind === 'light' && j.kind === 'light-key'));
    // Each job's findings in order; skip(raw, pass) leaves out a sighting.
    const take = (job, skip = null) => {
      const r = results[job.i];
      if (!r) return 0;
      remeasured += r.remeasured;
      let n = 0;
      for (const [raw, pass] of r.events) { if (skip?.(raw, pass)) continue; record(raw, pass); n++; }
      if (r.timedOut) timedOut(job.pass.mode, job.pass.w, r.timedOut, job.pass.label, job.pass.resize);
      for (const a of r.abandoned ?? []) abandoned(job.pass.mode, job.pass.w, a, job.pass.label);
      return n;
    };

    if (watched.timedOut) timedOut('load', widths[0], watched.timedOut, `${widths[0]} px, the watch load`);
    if (plan.scanTimedOut) timedOut('load', widths[0], plan.scanTimedOut, `${widths[0]} px, the breakpoint scan`);
    // Pass set 1: light, 100% text, every width; contrast and fonts at the
    // key widths, light and dark.
    for (const job of jobsOf('light')) {
      const r = results[job.i];
      const w = job.pass.w, d = r?.data;
      if (d) {
        if (d.textSizes) sizes.base = d.textSizes;
        for (const k of ['graphics', 'elements', 'text', 'relativeSpacing', 'ignored']) coverage[k] = Math.max(coverage[k], d.counts[k]);
        for (const [k, v] of Object.entries(d.fontSizes)) distinct.fontSizes[k] = Math.max(distinct.fontSizes[k] ?? 0, v);
        for (const [k, v] of Object.entries(d.spacing)) distinct.spacing[k] = Math.max(distinct.spacing[k] ?? 0, v);
        for (const [k, v] of Object.entries(d.radii)) distinct.radii[k] = Math.max(distinct.radii[k] ?? 0, v);
        for (const [k, v] of Object.entries(d.graphicFontSizes)) distinct.insideGraphics[k] = Math.max(distinct.insideGraphics[k] ?? 0, v);
        for (const [sel, texts] of Object.entries(d.spacingText)) obs.sizes.set(`${sel}|${w}`, texts);
        distinct.perWidth.push({ w, fontSizes: Object.keys(d.fontSizes).length, spacing: Object.keys(d.spacing).length });
        for (const [sel, prop, v] of d.spacingObs) { const k = sel + '|' + prop; if (!obs.spacing.has(k)) obs.spacing.set(k, new Map()); obs.spacing.get(k).set(w, v); }
        for (const [sel, ...v] of d.typeObs) { if (!obs.type.has(sel)) obs.type.set(sel, new Map()); obs.type.get(sel).set(w, v); }
        for (const [k, v] of Object.entries(d.labels)) if (!obs.labels.has(k)) obs.labels.set(k, v);
        for (const [k, v] of Object.entries(d.texts ?? {})) if (v && !obs.texts.has(k)) obs.texts.set(k, v);
      }
      if (r) {
        coverage.contrastSamples += r.coverage.contrastSamples; coverage.contrastSkipped += r.coverage.contrastSkipped;
        coverage.fontGroups = Math.max(coverage.fontGroups, r.fontGroups);
        for (const [k, v] of r.fonts) renderedFonts.set(k, v);
        if (r.drawing) drawing.push(...r.drawing);
        consoleErrors.push(...r.errors);
      }
      take(job);
    }
    for (const f of [...(watched.failed ?? []), ...plan.jobs.flatMap((job) => results[job.i]?.failed ?? [])]) if (!failed.has(f.url)) failed.set(f.url, f);
    const LIGHT = { mode: 'light' }, BIG = { mode: '200% text', text: 200 };
    // Fluidity needs three widths: a value is fluid when it takes three or
    // more values across the sweep, so below that a clamp() cannot be told
    // from a fixed value, and nothing that needs a value to be fixed is
    // reported (a fixed value off a scale, px that should be rem).
    const fluidity = widths.length >= 3 ? 'judged' : 'unknown';
    for (const f of scaleFindings(obs, system, widths, distinct)) if (fluidity === 'judged' || f.scale?.kind !== 'fixed') addFinding(f, LIGHT);

    // Pass set 2: the browser's text size doubled (16 px default becomes 32 px).
    for (const job of jobsOf('200')) {
      const d = results[job.i]?.data;
      if (d) {
        if (d.textSizes) sizes.doubled = d.textSizes;
        for (const [sel, texts] of Object.entries(d.spacingText)) {
          const was = new Map(obs.sizes.get(`${sel}|${job.pass.w}`));
          obs.grown.set(`${sel}|${job.pass.w}`, texts.some(([t, size]) => size > was.get(t) * 1.3));
        }
        for (const [sel, prop, v] of d.spacingObs) { const k = sel + '|' + prop; if (!obs.spacing2.has(k)) obs.spacing2.set(k, new Map()); obs.spacing2.get(k).set(job.pass.w, v); }
      }
      take(job);
    }
    // Text whose size does not follow the browser's text size: set in px or
    // vw only. Measured at the last key width, default against doubled.
    let textScaling = null;
    if (sizes.base && sizes.doubled) {
      const keys = Object.keys(sizes.base).filter((k) => k in sizes.doubled);
      const fixed = keys.filter((k) => sizes.doubled[k] <= sizes.base[k] * 1.05);
      textScaling = { measured: keys.length, unchanged: fixed.length, examples: fixed.slice(0, 5), width: keyWidths.at(-1) };
      if (fixed.length) {
        const bySize = new Map();
        for (const k of fixed) bySize.set(sizes.base[k], (bySize.get(sizes.base[k]) || 0) + 1);
        const sizesText = [...bySize].sort((a, b) => a[0] - b[0]).map(([v, n]) => `${v} px (${n})`).join(', ');
        addFinding({ check: 'text-resize', severity: 'warning', key: 'all', mode: '200% text', widths: [keyWidths.at(-1)], count: fixed.length,
          message: `${fixed.length} of ${keys.length} text elements keep their size when the browser's default text size is doubled, so they are set in px or vw alone and ignore the reader's setting. Sizes affected: ${sizesText}. Set font sizes in rem, or give clamp() rem limits.`,
          elements: fixed.map((k) => ({ sel: k, label: obs.labels.get(k) || k, ...(obs.texts.get(k) ? { text: obs.texts.get(k) } : {}) })) }, BIG);
      }
    }
    if (fluidity === 'judged') for (const f of spacingUnitFindings(obs)) addFinding(f, BIG);

    // The resize pass, in Chromium: load at one width, resize to another,
    // measure. A finding the fresh load at the second width also had adds
    // nothing; any other is reported as seen after that resize.
    const resizeTake = (kind, freshMode, name) => {
      const jobs = jobsOf(kind);
      let n = 0;
      for (const job of jobs) n += take(job, (raw) => (issues.get(raw.check + '|' + raw.key)?.seen[freshMode] ?? []).includes(job.pass.w));
      log(`  ${name}, resize pass: ${plural(jobs.length, 'resize')}, ${plural(n, 'finding')} not seen on a fresh load`);
    };
    resizeTake('resize', 'light', 'Chromium');
    // The page may not be the page people see: a request failed, the
    // network never went quiet, the --wait-for selector never appeared, the
    // page never went still, or elements appeared after it had gone still.
    pageLoadFindings(addFinding, LIGHT, widths, failed, watched, o, W);

    // Pass set 3: device pixel ratio 2, hairlines only.
    for (const job of jobsOf('2x')) take(job);

    // Pass set 4: WebKit and Firefox, light, layout checks only, each a
    // fresh load; then their resize pass.
    const engines = { widths: plan.engineWidths, checks: ENGINE_CHECKS, browsers: { chromium: browser.version() }, notRun: {} };
    for (const name of plan.engines) {
      const mine = plan.jobs.filter((j) => j.pass.engine === name);
      const skipped = mine.map((j) => results[j.i]).find((r) => r?.skipped);
      if (skipped) { engines.notRun[name] = skipped.skipped; log(`  ${ENGINE_NAMES[name]}: not run, ${skipped.skipped}`); continue; }
      const broke = mine.find((j) => results[j.i]?.failedEngine);
      if (broke) { engines.notRun[name] = `failed at ${broke.pass.w} px: ${results[broke.i].failedEngine}`; log(`  ${ENGINE_NAMES[name]}: ${engines.notRun[name]}`); }
      const v = merging ? shards.find((s) => s.browsers?.[name])?.browsers[name] : (await others.get(name))?.b?.version();
      if (v) engines.browsers[name] = v;
      for (const job of jobsOf('engine:' + name)) take(job);
      resizeTake('engine-resize:' + name, name, ENGINE_NAMES[name]);
    }

    // ------------------------------------------------ phase 4: crops
    for (const it of issues.values()) {
      if (!it.cropWaits) continue;
      delete it.cropWaits;
      if (!cropQueue.some((q) => q.it === it)) it.notCropped = 'None of its elements was in view at any width it was seen at, so it has no crop.';
    }
    t0 = Date.now();
    const cropsDone = phase('crops');
    let cropCount = 0;
    const cropJobs = groupCrops(cropQueue);
    const cropResults = await pool(cropJobs, cropJobs.map((_, i) => i), workers, (cj) => care.whole(url, async () => {
      const pass = cj.pass;
      let b = browser;
      if (pass.engine) { const e = await engineBrowser(pass.engine); if (e.error) return { shots: [] }; b = e.b; }
      let ctx = null, frame = null;
      const shots = [];
      try {
        await within(TO.load + TO.check, 'loading the page to crop the findings', async () => {
          ctx = await newContext(b, { dpr: pass.dpr ?? 1, width: pass.resize ? pass.resize[0] : pass.w, stop: o.atFrame ?? 0, phone: isPhone(pass) });
          const page = await openPass(ctx, pass);
          if (pass.scheme === 'dark') await page.emulateMedia({ colorScheme: 'dark' });
          if (page.viewportSize()?.width !== pass.w) await page.setViewportSize({ width: pass.w, height: VIEW_H });
          await page.evaluate(() => scrollTo(0, 0));
          await settle(page);
          await waitStill(page, T, watched.until);
          // Held for the captures: the frame is recorded with each crop.
          if (o.freeze !== false) frame = (await freeze(page)).frame;
          for (const q of cj.items) {
            if (q.find) {
              const rects = await page.evaluate((sels) => sels.map((s) => {
                let el = null; try { el = document.querySelector(s); } catch { /* bad selector */ }
                if (!el) return null;
                const r = el.getBoundingClientRect();
                return [r.left + scrollX, r.top + scrollY, r.width, r.height].map((v) => Math.round(v * 100) / 100);
              }), q.it.elements.map((e) => e.sel));
              q.it.elements.forEach((e, i) => { e.rect = rects[i] || [0, 0, 0, 0]; });
              const els = q.it.elements.filter((e) => e.rect[2] > 0);
              if (outDir && els.length) shots.push([q, await crop(page, { elements: els, marks: [], crop: 'each' }, q.n)]);
            } else if (outDir) shots.push([q, await crop(page, q.raw, q.n)]);
          }
        });
      } catch (e) {
        // A crop's page that the server does not send (a failed or stalled
        // load) leaves its findings without crops; it does not end the run.
        if (!(e instanceof StepTimeout)) { log(`  ${cj.pass.label}: the page could not be loaded for the crops (${String(e.message || e).split('\n')[0]})`); return { shots, frame }; }
        return { shots, frame, timedOut: { step: e.step, ms: e.ms } };
      } finally { await closeQuietly(ctx); }
      return { shots, frame };
    }).catch((e) => { if (!(e instanceof TurnedAway)) throw e; log(`  ${cj.pass.label}: no crops, since ${e.message}`); return { shots: [] }; }));
    // Named in the order the findings asked for them, up to o.maxCrops.
    const byQ = new Map();
    cropResults.forEach((cr, i) => {
      for (const [q, imgs] of cr.shots) byQ.set(q, cr.frame ? imgs.map((im) => (im.composited ? im : { ...im, frame: cr.frame })) : imgs);
      if (cr.timedOut) timedOut(cropJobs[i].pass.mode, cropJobs[i].pass.w, cr.timedOut, cropJobs[i].pass.label, cropJobs[i].pass.resize);
    });
    for (const q of cropQueue) {
      const imgs = byQ.get(q) ?? [];
      if (cropCount >= (o.maxCrops ?? 400)) { for (const im of imgs) rmSync(im.tmp, { force: true }); continue; }
      for (const im of imgs) {
        const name = `crops/${q.it.id}-${q.it.crops.length + 1}.png`;
        renameSync(im.tmp, join(outDir, name));
        q.it.crops.push({ path: name, zoom: im.zoom, at: q.pass.label, region: im.region, ...(im.composited ? { composited: true } : {}), ...(im.frame ? { frame: im.frame } : {}), ...(q.pass.engine ? { engine: q.pass.engine } : {}) });
        cropCount++;
      }
    }
    cropsDone();
    clock.crops = (Date.now() - t0) / 1000;
    if (cropJobs.length) took.push(['crop', clock.crops * Math.min(workers, cropJobs.length) / cropJobs.length]);
    log(`  crops: ${plural(cropCount, 'image')} from ${plural(cropJobs.length, 'page')}, ${duration(clock.crops)}`);

    // ------------------------------------- phase 5: motion, alone
    // In Chromium at the last key width, with motion allowed and again with
    // prefers-reduced-motion: reduce. Held to one limit as a whole; on a
    // timeout every context it opened is closed, and the report has no
    // motion section. Its findings are cropped as they are recorded.
    let motion = null;
    // Nothing else may be open: a context a timed-out step left behind is
    // closed first.
    for (const c of browser.contexts()) await closeQuietly(c);
    t0 = Date.now();
    if (passes.has('motion') && o.lock !== false) unlock = takeLock('motion', estimate(timings, pageKey, 'motion').s);
    const motionDone = phase('motion');
    const othersAtMotion = browser.contexts().length;
    const timedValues = new Map(); // fingerprint -> what each motion pass that raised the finding measured
    let motionTries = 1;
    const countedFlash = new Set(); // a script's flashes counted on the controlled clock: not timed
    const noteTimed = (raw) => { if (timedIn(raw) === 'motion' && typeof raw.timed === 'number' && !countedFlash.has(raw.check + '|' + raw.key)) { const k = raw.check + '|' + raw.key; if (!timedValues.has(k)) timedValues.set(k, []); timedValues.get(k).push(raw.timed); } };
    loads.motion.before = tenv.now();
    // A finding that is recorded stays, so a pass is not done anew after its first.
    let merged = 0;
    const motionMerge = async (page, raw, pass) => {
      merged++;
      if (raw.timed !== undefined && countedFlash.has(raw.check + '|' + raw.key)) return;
      noteTimed(raw);
      const r = { events: [] };
      await keep(page, r, [raw], pass);
      const q = record(raw, pass);
      if (q && outDir && cropCount < (o.maxCrops ?? 400)) {
        for (const im of await crop(page, raw, `m${cropQueue.length}`)) {
          const name = `crops/${q.it.id}-${q.it.crops.length + 1}.png`;
          renameSync(im.tmp, join(outDir, name));
          q.it.crops.push({ path: name, zoom: im.zoom, at: pass.label, region: im.region });
          cropCount++;
        }
      }
    };
    // A script's flashes after load are counted first, on a controlled clock. If that cannot be done, the motion
    // pass below still reads them off its own clock, under the timing rule.
    let flashClock = null;
    if (passes.has('motion') && o.flashClock !== false) try {
      const w = keyWidths.at(-1);
      flashClock = await care.whole(url, () => within(TO.check, 'the script flash count', () => scriptFlashes(browser, url, w, async (page, raw) => {
        countedFlash.add(raw.check + '|' + raw.key);
        await motionMerge(page, raw, { w, mode: 'motion', label: `${w} px, motion`, dpr: 1 });
      }, TO.frame, o.getOnly)), { again: () => merged === 0 });
      log(`  ${w} px, script flashes: ${flashClock.seconds} s of page time on the controlled clock, ${plural(flashClock.findings, 'finding')}`);
    } catch (e) {
      flashClock = { counted: false, why: String(e.message || e).split('\n')[0] };
      log(`  script flashes were not counted on the controlled clock (${flashClock.why}); the motion pass reads them off its own clock`);
      // Out of time: said as a finding. Nothing is left unmeasured (the motion pass reads the flashes), so the
      // run stays complete; what changes is the clock, and with it whether a flash counts on a loaded machine.
      if (e instanceof StepTimeout) {
        const w = keyWidths.at(-1), label = `${w} px, motion`, frame = e.step === FRAME_STEP;
        issues.set('flash|controlled-clock', { id: nextId(), fingerprint: 'flash|controlled-clock', check: 'flash', severity: 'info', count: 1, elements: [], seen: { motion: [w] }, crops: [], first: label,
          abandoned: { step: 'the script flash count', limit: Math.round(e.ms / 1000) },
          message: `The script flash count was abandoned (${label}): ${frame ? `a frame callback of the page did not return within ${Math.round(e.ms / 1000)} s on the controlled clock, where page time is paused while a callback runs, so a callback that waits on performance.now() or Date.now() never ends` : `it did not finish within ${Math.round(e.ms / 1000)} s`}. A script's flashes were read on the motion pass's own clock instead, under the timing rule: on a loaded machine or a software renderer such a flash is info, not an error.` });
      }
      for (const c of browser.contexts()) await closeQuietly(c);
    }
    merged = 0;
    if (passes.has('motion')) try {
      motion = await care.whole(url, () => within(TO.motion, 'the motion passes', () => motionPasses(browser, url, o, system, keyWidths.at(-1), motionMerge, log, T, watched.until)), { again: () => merged === 0 });
    } catch (e) {
      if (e instanceof TurnedAway) { turned.push({ at: 'motion', status: e.status }); log(`  motion: ${e.message}`); } else if (!(e instanceof StepTimeout)) throw e;
      else {
        timedOut('motion', keyWidths.at(-1), e, `${keyWidths.at(-1)} px, motion`);
        log(`  ${keyWidths.at(-1)} px, motion: timed out after ${Math.round(e.ms / 1000)} s`);
      }
      for (const c of browser.contexts()) await closeQuietly(c);
      motion = null;
    }
    if (motion && flashClock) motion.flashClock = flashClock;
    // Where the motion pass timed a finding and the machine allows a
    // verdict, it runs twice more, measuring only.
    if (motion && timedValues.size && !environmentCauses({ cpus: tenv.cpus, load: { before: loads.motion.before, after: tenv.now() }, renderer: tenv.renderer }).length) {
      for (let k = 1; k < RUNS; k++) {
        try { await care.whole(url, () => within(TO.motion, 'the motion passes, again', () => motionPasses(browser, url, o, system, keyWidths.at(-1), async (page, raw) => noteTimed(raw), () => {}, T, watched.until)), { again: () => false }); motionTries++; }
        catch (e) { if (!(e instanceof StepTimeout) && !(e instanceof TurnedAway)) throw e; for (const c of browser.contexts()) await closeQuietly(c); break; }
      }
      log(`  motion timed ${plural(timedValues.size, 'finding')}: measured ${RUNS} times`);
    }
    if (passes.has('motion')) loads.motion.after = tenv.now();
    unlock();
    // The timing rule: a finding that rests on a measured time counts only
    // on a machine that was not loaded and did not draw in software, and
    // when all three measurements were over the limit. Otherwise it is info.
    for (const it of issues.values()) {
      const ph = countedFlash.has(it.fingerprint) ? null : timedIn(it);
      if (!ph) continue;
      const values = ph === 'motion' ? timedValues.get(it.fingerprint) ?? [] : (watched.values ?? []).map((v) => v[it.fingerprint.split('|').at(-1)]);
      const v = judge(values, { cpus: tenv.cpus, load: loads[ph], renderer: tenv.renderer }, ph === 'motion' ? motionTries : (watched.values ?? []).length || 1);
      it.timing = v;
      if (!v.reliable) {
        it.timing.was = it.severity;
        it.severity = 'info';
        it.message += ` Timing unreliable (${v.causes.join('; ')}): reported as info, and it does not fail a run.`;
        const m = new Set([...(it.measured ?? []), 'message']); it.measured = [...m];
      }
    }
    if (!system && o.measured !== false) for (const it of issues.values()) turnDown(it);
    motionDone({ others: othersAtMotion });
    clock.motion = (Date.now() - t0) / 1000;
    took.push(['motion', clock.motion]);

    // Where the engines disagree, at the widths all three ran.
    const ran = ['chromium', ...Object.keys(engines.browsers).filter((n) => n !== 'chromium')];
    engines.differences = [];
    for (const it of issues.values()) {
      if (!ENGINE_CHECKS.includes(it.check)) continue;
      const inE = { chromium: (it.seen.light || []).some((w) => engines.widths.includes(w)) };
      for (const n of ran.slice(1)) inE[n] = (it.seen[n] || []).length > 0;
      const r = it.render || {};
      const look = Object.fromEntries(ran.map((n) => [n, r[n] ? (r[n].blurred ? 'blurred' : r[n].crisp ? 'crisp' : 'unclear') : null]));
      const found = ran.map((n) => inE[n]);
      const looks = ran.map((n) => look[n]).filter(Boolean);
      if (new Set(found).size > 1 || new Set(looks).size > 1) engines.differences.push({ id: it.id, check: it.check, found: inE, render: it.check === 'hairline-subpixel' ? look : undefined });
    }

    // Report.
    for (const it of issues.values()) {
      if (!it.render) continue;
      const parts = Object.entries(it.render).map(([n, r]) => {
        const k = r.crisp + r.blurred;
        if (!k) return `${ENGINE_NAMES[n]} could not be measured (line too faint or too short)`;
        return `${ENGINE_NAMES[n]} ${r.blurred ? `blurs the line across two pixels (${r.blurred} of ${k} samples)` : `snaps it to whole pixels (${k} of ${k} samples crisp)`}`;
      });
      it.message += ` As rendered: ${parts.join('; ')}.`;
    }
    for (const it of issues.values()) {
      if (it.check !== 'broken-word' || !it.broken?.length) continue;
      it.message = brokenWordMessage(it.broken, it.elements.length);
      it.count = new Set(it.broken.flatMap((b) => b.words)).size;
      delete it.broken;
    }
    const list = [...issues.values()].map((it) => ({
      ...it,
      title: CHECKS[it.check].title, rule: CHECKS[it.check].rule,
      seen: Object.fromEntries(Object.entries(it.seen).map(([m, ws]) => [m, ws.every((x) => typeof x === 'number') ? rangeText(ws) : [...new Set(ws)].join(', ')])),
    })).sort((a, b) => SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity)
      || Object.keys(CHECKS).indexOf(a.check) - Object.keys(CHECKS).indexOf(b.check)
      || a.id.localeCompare(b.id));
    const byCheck = {};
    for (const c of Object.keys(CHECKS)) byCheck[c] = { error: 0, warning: 0, info: 0 };
    for (const it of list) byCheck[it.check][it.severity]++;
    // Arrays of [value, count]: objects with numeric keys do not keep their order.
    const sortNum = (x) => Object.entries(x).map(([k, v]) => [parseFloat(k), v]).sort((a, b) => a[0] - b[0]);
    const resize = { pairs: plan.pairs.map(([a, b]) => `${a}→${b}`), breakpoints: plan.pairs.filter(([a, b]) => Math.abs(widths.indexOf(a) - widths.indexOf(b)) === 1).length / 2 };
    // report/1: complete unless a step timed out or the page never showed
    // what --wait-for named; then partial, saying which.
    const nAbandoned = list.filter((i) => i.check === 'timed-out' && i.abandoned).length;
    const nStopped = list.filter((i) => i.check === 'timed-out' && !i.abandoned).length;
    // The server's health: the jobs run again, and the jobs dropped.
    const health = { retried: [], dropped: [] };
    for (const job of plan.jobs) for (const k of ['retried', 'dropped']) if (results[job.i]?.[k]) health[k].push({ job: job.pass.label, failed: results[job.i][k].failed });
    if (plan.scanTurnedAway) turned.push({ at: 'the page between two widths', status: plan.scanTurnedAway });
    for (const job of plan.jobs) if (results[job.i]?.turnedAway) turned.push({ at: job.pass.label.replaceAll(',', ''), status: results[job.i].turnedAway });
    const nameJobs = (js) => js.map((j) => `${j.job} (${j.failed.slice(0, 3).map((q) => `${q.method} ${q.url}, ${q.why}`).join('; ')}${j.failed.length > 3 ? `; and ${j.failed.length - 3} more` : ''})`).join('; ');
    const gaps = [
      health.dropped.length ? `the server failed ${plural(health.dropped.length, 'job')} twice, and ${health.dropped.length === 1 ? 'it was' : 'they were'} dropped with nothing measured: ${nameJobs(health.dropped)}` : '',
      nStopped ? `${nStopped} ${nStopped === 1 ? 'step' : 'steps'} timed out, and nothing after ${nStopped === 1 ? 'it' : 'them'} was measured at ${nStopped === 1 ? 'that width' : 'those widths'}` : '',
      nAbandoned ? `${nAbandoned} ${nAbandoned === 1 ? 'step was' : 'steps were'} abandoned at ${nAbandoned === 1 ? 'its' : 'their'} time limit, and the rest of ${nAbandoned === 1 ? 'that width' : 'those widths'} was measured: ${list.filter((i) => i.abandoned).map((i) => `${i.abandoned.step} (${i.first})`).join('; ')}` : '',
      watched.waited === false ? `no element matched --wait-for ${o.waitFor}, so the page was measured without it` : '',
      watched.repeatBlocked ? `the first load could not be measured a second and third time (${watched.repeatBlocked}), so its timing findings are info` : '',
      ...turnedAwaySaid(turned).map((t) => t.replace(/\.$/, '')),
    ].filter(Boolean);
    const report = {
      schema: REPORT, specialist: 'itten', version: VERSION,
      status: gaps.length ? 'partial' : 'complete', ...(gaps.length ? { reason: gaps.join('; ') + '.' } : {}),
      // Every job dropped for the server's failures: only the first load was judged, and trying again may work.
      ...(plan.jobs.length && health.dropped.length + plan.jobs.filter((j) => results[j.i]?.turnedAway).length === plan.jobs.length ? { blocked: true } : {}),
      subject: url, started: started.toISOString(),
      tool: 'itten-inspector', date: new Date().toISOString(),
      environment: { platform: `${platform()} ${release()}`, browser: `Chromium ${browser.version()}`, timing: { cpus: tenv.cpus, renderer: tenv.renderer, software: isSoftware(tenv.renderer), load: loads } },
      mode: system ? 'system' : 'distinct', system: o.systemPath ?? null,
      sweep: { tier, fluidity, fingerprints: FP, ...(passes.size < PASSES.length ? { passes: PASSES.filter((p) => passes.has(p)) } : {}), widths: rangeText(widths), keyWidths, height: VIEW_H, schemes: ['light', 'dark'], text: ['100%', '200% (browser default font size 32 px)'], dpr: [1, 2], engines: engines.widths, load: 'fresh at every width', resize, breakpoints: plan.breakpoints, added: plan.added },
      schedule: { workers, jobs: plan.jobs.length, shards: shards ? shards.length : null, phases, seconds: { total: Math.round((Date.now() - clock.start) / 100) / 10, jobs: clock.jobs ?? null, crops: clock.crops, motion: clock.motion } },
      coverage,
      health,
      notJudged: [
        ...(health.retried.length ? [`The server failed ${plural(health.retried.length, 'job')} once; each was run again, and the second run is the one reported: ${nameJobs(health.retried)}.`] : []),
        ...(fluidity === 'unknown' ? [`Fluidity: ${plural(widths.length, 'width')} measured (${rangeText(widths)} px), and a value is fluid when it takes three or more values across the sweep, so whether a spacing or type value is fixed or follows the viewport is unknown. Not reported from this run: fixed values off the spacing or type scale, and spacing in px. Measure three or more widths (quick mode, --fast or --full) to judge them.`] : []),
        ...([...issues.values()].some((i) => i.timing?.reliable === false) ? [`Timing: ${plural([...issues.values()].filter((i) => i.timing?.reliable === false).length, 'finding')} that rest on a measured time are reported as info, timing unreliable (each says why; the machine is in environment.timing). A timing finding counts only when it is over its limit in all ${RUNS} measurements, with the load average below half the CPU count and no software renderer; over it in some of them, it is info.`] : []),
        ...(fast ? ['The fast tier, after a change: Chromium only, light, 100% text, at ' + rangeText(widths) + ' px, layout, line and structure checks only. Not run: contrast and fonts, 200% text, device pixel ratio 2, the resize pass, WebKit and Firefox, and motion. Run quick mode for those.']
          : passes.size < PASSES.length ? [`Only some passes ran (${[...passes].join(', ')}); not run: ${PASSES.filter((p) => !passes.has(p)).join(', ')}.`] : []),
        `Insides of drawn content: svg, canvas, img, video, picture, iframe, object, embed, math, audio, and role="img" (mark a diagram drawn with HTML elements role="img"). Their outer boxes are measured. A figure's tables, text and caption are measured like the rest of the page. Skipped on this page: ${coverage.graphics} graphics.`,
        'States other than the default: hover, focus-visible, active, disabled, empty, loading and error are not measured (CRF-15).' + (passes.has('motion') ? ' Hover, focus and clicks are used only to start motion for the motion checks.' : ''),
        'Text drawn by ::before, ::after or ::marker, inside shadow DOM, or inside canvas and WebGL.',
        'Icon optical centring and stroke weight (CRF-09, CRF-10) and text-box trim (CRF-05).',
        'Moving backgrounds are sampled in two frames 400 ms apart, not at their worst frame.',
        `Fonts are judged against the fonts installed on this machine (${platform()}); another platform can fall back differently.`,
        'Layout checks run in the light scheme only; the dark scheme is checked for contrast and fonts.',
        ...(passes.has('motion') ? ['Motion is recorded in Chromium at the last key width: animations running after load, and what hovering each element that declares a transition, tabbing through up to 40 focus stops, and clicking up to 15 buttons and toggles (twice, then Escape) start; frames while doing so and while scrolling the page and each scroll container by wheel, at full speed and again with the CPU slowed to a reference device (a benchmark index of 400 by default, set with --reference-index); frames are judged by the long animation frames Chromium reports, those over 50 ms. Links and submit buttons are not clicked, navigations are aborted, and motion that only scripts or timers start later is seen only if it runs while recording.'] : []),
        'Typographic checks judge the lines Chromium draws; WebKit and Firefox break lines a little differently. Printed pages are not paginated, so orphans and widows across pages are not judged.',
        'Breakpoints are read on one page resized across the sweep in 16 px steps; two breakpoints less than 16 px apart can be found as one.',
      ],
      summary: {
        error: list.filter((i) => i.severity === 'error').length,
        warning: list.filter((i) => i.severity === 'warning').length,
        info: list.filter((i) => i.severity === 'info').length,
        byCheck,
      },
      distinct: { fontSizes: sortNum(distinct.fontSizes), spacing: sortNum(distinct.spacing), radii: sortNum(distinct.radii), fixed: distinct.fixed, fluid: distinct.fluid, sweep: distinct.sweep, svgTextSizes: sortNum(distinct.insideGraphics), perWidth: distinct.perWidth },
      renderedFonts: [...renderedFonts.values()],
      drawing,
      textScaling,
      engines,
      pageErrors: [...new Set(consoleErrors)].slice(0, 20),
      motion,
      load: { networkIdle: watched.networkIdle, waitFor: o.waitFor ?? null, waited: watched.waited, settle: o.settle ?? 0, failedRequests: [...failed.values()].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)),
        timing: { benchmarkIndex: T.index, scale: T.scale, window: T.window, horizon: T.horizon, ceiling: T.ceiling, ...(slowed ? { slowed: { from: slowed.index, rate: slowed.rate } } : {}) },
        watched: { for: watched.watched, still: watched.still, stillAt: watched.quietAt, late: watched.late.length, lastLate: watched.until }, remeasured },
      // finding/1 (inspector/finding.js, schema/finding.schema.json).
      findings: list.map((i) => toFinding(i, pagePath(url))),
    };
    // Against a committed baseline: what this run adds and what it fixes.
    if (o.baseline) report.baseline = compare(report, readBaseline(o.baseline), o.baseline, o.page);
    if (o.writeBaseline) writeBaseline(o.writeBaseline, report, o.page);
    if (outDir) {
      writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
      writeFileSync(join(outDir, 'report.html'), renderHtml(report));
    }
    if (o.timings !== false) { for (const [k, s] of took) recordTime(timings, pageKey, k, s); writeTimings(timings, o.timings); }
    log(`Done in ${duration((Date.now() - clock.start) / 1000)}: alone ${duration(took.filter(([k]) => ['bench', 'watch', 'scan'].includes(k)).reduce((n, [, s]) => n + s, 0))}, jobs ${clock.jobs != null ? duration(clock.jobs) : 'merged'}, crops ${duration(clock.crops)}, motion ${duration(clock.motion)}.`);
    return report;
  } finally {
    unlock();
    dog?.stop();
    for (const p of others.values()) { const e = await p; await e.b?.close().catch(() => {}); }
    await browser.close();
  }

  // Crops for one finding at one pass, written to temporary files; the
  // caller names them once every crop is in. raw.crop says how: 'each'
  // element on its own, 'marks' around each mark, or else the elements
  // together with their marks.
  async function crop(page, raw, tag) {
    const groups = raw.crop === 'each'
      ? raw.elements.slice(0, 3).map((e) => ({ boxes: [e.rect], marks: [] }))
      : raw.crop === 'marks'
        ? raw.marks.slice(0, 3).map((m) => ({ boxes: [], marks: [m], region: [Math.min(m.x1, m.x2) - 40, m.y1 - 48, Math.min(Math.abs(m.x2 - m.x1), 640) + 80, Math.abs(m.y2 - m.y1) + 96] }))
        : [{ boxes: raw.elements.slice(0, 4).map((e) => e.rect), marks: raw.marks }];
    const dims = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
    const out = [];
    for (const g of groups) {
      let x, y, w, h, img;
      if (raw.frame) {
        // A finding over a moving background brings the frame it was
        // measured in (contrastIssues): a page loaded again shows another.
        [x, y, w, h] = raw.frame.region;
        img = decodePng(Buffer.from(raw.frame.png, 'base64'));
      } else {
        [x, y, w, h] = cropRegion(g.boxes, dims, g.region);
        try { img = decodePng(await page.screenshot({ clip: { x, y, width: w, height: h }, fullPage: true })); } catch { continue; }
      }
      const z = img.width * 4 <= 1440 ? 4 : img.width * 3 <= 1440 ? 3 : 2;
      const big = upscale(img, z);
      for (const b of g.boxes) outline(big, (b[0] - x) * z - 1, (b[1] - y) * z - 1, b[2] * z + 1, b[3] * z + 1, [230, 0, 150]);
      for (const m of g.marks || []) for (const d of [0, 1]) outline(big, (m.x1 - x) * z + d, (m.y1 - y) * z + d, (m.x2 - m.x1) * z, (m.y2 - m.y1) * z, [0, 120, 255]);
      const tmp = join(outDir, 'crops', `.${tag}-${out.length + 1}.png`);
      writeFileSync(tmp, encodePng(big.width, big.height, big.data));
      out.push({ tmp, zoom: z, region: [x, y, w, h], ...(raw.frame ? { composited: true, ...(raw.frame.at ? { frame: raw.frame.at } : {}) } : {}) });
    }
    return out;
  }
}

// The phases that time things (the benchmark, the watch load, motion) must
// run alone: no other phase overlaps them and no other browser context is
// open when they start. Returns what broke that, as sentences.
// Whether any of a finding's elements has a box inside the page's width and below its top: a crop of
// elements that are all off to a side or above it (a drawer at left: -300px) shows nothing. A finding
// without element boxes is in view.
export function elementsInView(elements, width) {
  const rects = (elements ?? []).map((e) => e.rect).filter((r) => Array.isArray(r) && r.length === 4);
  return !rects.length || rects.some(([x, y, w, h]) => w > 0 && h > 0 && x + w > 0 && x < width && y + h > 0);
}

export const TIMING_PHASES = ['benchmark', 'watch load', 'motion'];
export function phaseOverlaps(phases) {
  const out = [];
  for (const p of phases.filter((x) => TIMING_PHASES.includes(x.name))) {
    if (p.others) out.push(`${p.name} began with ${plural(p.others, 'other browser context')} open`);
    for (const q of phases) if (q !== p && q.end !== null && p.end !== null && q.start < p.end && p.start < q.end) out.push(`${p.name} (${p.start}–${p.end} ms) overlapped ${q.name} (${q.start}–${q.end} ms)`);
  }
  return out;
}

// Every job of a run, in the order a serial run takes them and their
// findings are recorded in: each width at 100% text in Chromium (contrast
// and fonts at the key widths), each at 200% text, the Chromium resizes,
// the two widths at 2x, then per engine its widths and its resizes.
function makePlan(widths, keyWidths, engineWidths, engineNames, scan, added, passes = new Set(PASSES)) {
  const jobs = [];
  const J = (kind, body, pass, extra = {}) => jobs.push({ i: jobs.length, kind, body, pass, ...extra });
  const key = passes.has('contrast') ? keyWidths : [];
  if (passes.has('light')) for (const w of widths) J(key.includes(w) ? 'light-key' : 'light', 'light', { w, mode: 'light', label: `${w} px, light`, dpr: 1, checks: LAYOUT }, { chromiumText: true });
  if (passes.has('200')) for (const w of widths) J('200', 'text200', { w, mode: '200% text', text: 200, label: `${w} px, 200% text`, dpr: 1, checks: TEXT200 }, { chromiumText: true });
  const pairs = passes.has('resize') ? resizePairs(widths, scan.sigs, keyWidths.at(-1)) : [];
  const noHair = LAYOUT.filter((c) => c !== 'hairline-subpixel');
  for (const [a, b] of pairs) J('resize', 'layout', { w: b, mode: 'resize', resize: [a, b], label: `${b} px after resize from ${a} px`, dpr: 1, checks: noHair }, { chromiumText: true });
  if (passes.has('2x')) for (const w of [...new Set([keyWidths[0], keyWidths.at(-1)])]) J('2x', 'layout', { w, mode: '2x', label: `${w} px, 2×`, dpr: 2, checks: ['hairline-subpixel'] });
  for (const name of engineNames) {
    const N = ENGINE_NAMES[name];
    for (const w of engineWidths) J('engine:' + name, 'layout', { w, mode: name, engine: name, label: `${w} px, ${N}`, dpr: 1, checks: ENGINE_CHECKS });
    for (const [a, b] of resizePairs(engineWidths, scan.sigs, keyWidths.at(-1))) J('engine-resize:' + name, 'layout', { w: b, mode: `${N} resize`, engine: name, resize: [a, b], label: `${b} px after resize from ${a} px, ${N}`, dpr: 1, checks: ENGINE_CHECKS.filter((c) => c !== 'hairline-subpixel') });
  }
  return { widths, keyWidths, engineWidths, engines: engineNames, pairs, breakpoints: scan.breakpoints, added, scanTimedOut: scan.timedOut ?? null, ...(scan.turnedAway ? { scanTurnedAway: scan.turnedAway } : {}), jobs };
}

const countKinds = (jobs) => {
  const n = new Map();
  for (const j of jobs) { const k = j.kind.replace(/^light-key$/, 'light').replace(/:(\w+)$/, (_, e) => ' ' + ENGINE_NAMES[e]); n.set(k, (n.get(k) || 0) + 1); }
  return [...n].map(([k, v]) => `${v} ${k}`).join(', ');
};

// Crops asked for at the same pass share one page.
function groupCrops(queue) {
  const groups = new Map();
  queue.forEach((q, n) => {
    q.n = 'c' + n;
    const p = q.pass;
    const k = [p.mode, p.w, p.resize?.join('-'), p.engine, p.dpr ?? 1, p.text, p.scheme].join('|');
    if (!groups.has(k)) groups.set(k, { pass: p, items: [] });
    groups.get(k).items.push(q);
  });
  return [...groups.values()];
}

// The shards a run was split into, read back for --merge: the same plan in
// each, and every job measured by exactly one of them.
function readShards(dirs, url) {
  const shards = dirs.map((d) => {
    const f = /\.json$/.test(d) ? d : join(d, 'shard.json');
    try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { throw new Error(`cannot read the shard ${f}: ${e.message}`); }
  }).sort((a, b) => a.shard.i - b.shard.i);
  const plan = shards[0].plan;
  const results = new Array(plan.jobs.length);
  for (const s of shards) {
    if (s.version !== VERSION) throw new Error(`shard ${s.shard.i}/${s.shard.n} was written by Itten ${s.version}, not ${VERSION}`);
    if (JSON.stringify(s.plan.jobs) !== JSON.stringify(plan.jobs)) throw new Error(`shard ${s.shard.i}/${s.shard.n} planned other jobs than shard ${shards[0].shard.i}/${shards[0].shard.n}: run every shard with the same options on the same page`);
    if (timingKey(s.url) !== timingKey(url)) throw new Error(`shard ${s.shard.i}/${s.shard.n} inspected ${s.url}, not ${url}`);
    for (const [i, r] of Object.entries(s.results)) {
      if (results[i]) throw new Error(`job ${i} is in more than one shard`);
      results[i] = r;
    }
  }
  const missing = plan.jobs.filter((j) => !results[j.i]).map((j) => j.i);
  if (missing.length) throw new Error(`${plural(missing.length, 'job')} measured by no shard (${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}): a shard is missing; there should be ${shards[0].shard.n}`);
  return { plan, results, shards, watched: shards[0].watched };
}

// The page may not be the page people see: a request failed, the network
// never went quiet, the --wait-for selector never appeared, the page never
// went still, or elements appeared after it had gone still.
function pageLoadFindings(addFinding, at, widths, failed, watched, o, W) {
  const w = [widths[0]];
  const sec = (ms) => (ms / 1000).toFixed(1);
  // By URL: requests fail in the order the network answers, which changes
  // from run to run.
  const req = [...failed.values()].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  if (req.length) {
    const list = req.slice(0, 8).map((r) => `${r.method} ${r.url} (${r.type}, ${r.why})`).join('; ');
    addFinding({ check: 'page-load', severity: 'error', key: 'requests', mode: 'load', widths: w, count: req.length, elements: [], resources: req.map((r) => r.url),
      message: `${plural(req.length, 'request')} failed while the page was measured: ${list}${req.length > 8 ? `; and ${req.length - 8} more` : ''}. What was measured may be the page's error state. Fix the requests, then inspect again.` }, at);
  }
  if (watched.networkIdle === false) {
    addFinding({ check: 'page-load', severity: 'warning', key: 'busy', mode: 'load', widths: w, count: 1, elements: [],
      message: 'The network did not go quiet within 10 s of the load event, so the page was measured while requests were still running. If it draws from them, pass --wait-for with a selector for what appears last, or --settle with a wait in ms.' }, at);
  }
  if (watched.waited === false) {
    addFinding({ check: 'page-load', severity: 'error', key: 'wait-for', mode: 'load', widths: w, count: 1, elements: [],
      message: `--wait-for ${o.waitFor}: no element matched within 30 s of the load event, so the page was measured without it.` }, at);
  }
  if (watched.still === false) {
    addFinding({ check: 'page-load', severity: 'warning', key: 'never-still', mode: 'load', widths: w, count: 1, elements: [],
      message: `The page kept adding elements for ${sec(watched.watched)} s after the load event and never went ${W} ms without one, so it was measured while still drawing. Content that changes on purpose, such as a carousel or a live feed, can be marked data-itten-ignore="page-load" data-itten-ignore-subtree.` }, at);
  }
  const els = watched.late;
  if (els.length) {
    const ts = els.map((e) => e.t).sort((a, b) => a - b);
    const when = ts[0] === ts.at(-1) ? `${sec(ts[0])} s` : `${sec(ts[0])} to ${sec(ts.at(-1))} s`;
    const them = els.length === 1 ? 'it' : 'them';
    addFinding({ check: 'page-load', severity: 'warning', key: 'late', widths: w, count: els.length, elements: els.map(({ sel, label }) => ({ sel, label })),
      message: `${plural(els.length, 'element')} appeared ${when} after the load event, after the page had gone still at ${sec(watched.quietAt)} s (nothing added for ${W} ms). A screenshot, a test or a reader that takes the page as finished once it goes still sees the page without ${them}; the inspector waited for ${them} before measuring. The page was still drawing: a timer, an animation-frame chain or a slow request. If it is meant to, pass --wait-for with a selector for what appears last. Content that changes on purpose, such as a carousel, can be marked data-itten-ignore="page-load" data-itten-ignore-subtree.` }, at);
  }
}

// ------------------------------------------------- spacing and type scale
// Judged per element across the width sweep. A property that takes three or
// more values across the sweep is fluid (clamp, vw, %): its elements are
// grouped by the curve their values follow, so one rule is one finding.
// A fluid step's size at a viewport width: min up to minWidth, max from
// maxWidth, linear between, as clamp(min, a + b·vw, max) renders it.
const FLUID_TOLERANCE = 0.25;
export function fluidAt(f, w) {
  if (w <= f.minWidth) return f.min;
  if (w >= f.maxWidth) return f.max;
  return f.min + ((f.max - f.min) * (w - f.minWidth)) / (f.maxWidth - f.minWidth);
}

// Scale findings get their keys together, since two of one report must not
// share one (fingerprint.js). Each carries scale: { kind, value, properties }
// and sels, all its elements; sels is dropped once the key is made.
function keyed(list) {
  const keys = scaleKeys(list.map((f) => ({ check: f.check, props: f.scale.properties, sels: f.sels })));
  return list.map(({ sels, ...f }, i) => ({ ...f, key: keys[i] }));
}

// Spacing that keeps its size when the browser's text size is doubled is set
// in px: the gaps stay put while the text grows. Each margin, padding and gap
// is compared with itself at 100% and 200% text, at the same width. Values
// that follow the viewport (three or more across the sweep) are left to
// spacing-scale: in a clamp() between its limits the vw part does not follow
// the text by design, and whether the limits are in rem cannot be seen there.
function spacingUnitFindings(obs) {
  const groups = new Map();
  for (const [k, byW] of obs.spacing) {
    const at2 = obs.spacing2.get(k);
    if (!at2 || new Set(byW.values()).size >= 3) continue;
    const i = k.lastIndexOf('|'), sel = k.slice(0, i), prop = k.slice(i + 1);
    for (const [w, v] of byW) {
      // Where the text by it keeps its size as well, nothing grows apart: text-resize tells that.
      if (!obs.grown.get(`${sel}|${w}`)) continue;
      if (v < 2 || !at2.has(w) || Math.abs(at2.get(w) - v) >= 0.5) continue;
      let g = groups.get(v);
      if (!g) groups.set(v, (g = { sels: [], props: new Set(), ws: new Set(), n: 0 }));
      if (!g.sels.includes(sel)) { g.sels.push(sel); g.n++; }
      g.props.add(prop); g.ws.add(w);
    }
  }
  return keyed([...groups].sort((a, b) => a[0] - b[0]).map(([v, g]) => ({
    check: 'spacing-unit', severity: 'warning', scale: { kind: 'unit', value: v, properties: [...g.props] }, sels: g.sels, mode: '200% text', count: g.n, widths: [...g.ws].sort((a, b) => a - b),
    elements: g.sels.map((s) => ({ sel: s, label: obs.labels.get(s) || s, ...(obs.texts.get(s) ? { text: obs.texts.get(s) } : {}) })),
    message: `${v} px of ${[...g.props].join(', ')} stays ${v} px when the browser's text size is doubled, on ${plural(g.n, 'element')}: it is set in px, so the text grows and the gap does not. Set spacing in rem, the unit of the type (${Math.round((v / 16) * 10000) / 10000}rem at the default 16 px).`,
  })));
}

function scaleFindings(obs, system, widths, distinct) {
  const out = [];
  const frac = (v) => Math.abs(v - Math.round(v)) > 0.01;
  const label = (sel) => obs.labels.get(sel) || sel;
  const near = (scale, v) => [[...scale].reverse().find((x) => x < v), scale.find((x) => x > v)].filter((x) => x !== undefined).join(' or ');
  const sortW = (ws) => [...new Set(ws)].sort((a, b) => a - b);
  const curve = (byW) => widths.map((w) => (byW.has(w) ? JSON.stringify(byW.get(w)) : '')).join(',');

  // ok(v, w): the value is allowed at that width. onScale(v): it is a fixed step.
  const judge = (check, entries, ok, onScale, scaleText, noun) => {
    // entries: [{ sel, prop, byW: Map(w -> number) }]
    const fixed = new Map(), fluid = new Map();
    for (const e of entries) {
      const vals = [...new Set(e.byW.values())];
      if (vals.length >= 3) {
        // Against a system, a fluid value is reported where it leaves the
        // scale. Without one, nothing says which ranges are deliberate, so
        // every range is listed once, as info, type and spacing alike.
        const bad = [...e.byW].filter(([w, v]) => !ok(v, w));
        if (system && !bad.length) continue;
        const sig = curve(e.byW);
        let g = fluid.get(sig);
        if (!g) fluid.set(sig, (g = { sels: [], props: new Set(), byW: e.byW, bad: bad.map(([w]) => w) }));
        if (!g.sels.includes(e.sel)) g.sels.push(e.sel);
        if (e.prop) g.props.add(e.prop);
      } else {
        for (const v of vals) {
          if ([...e.byW].every(([w, x]) => x !== v || ok(v, w))) continue;
          let g = fixed.get(v);
          if (!g) fixed.set(v, (g = { sels: [], props: new Set(), ws: [], n: 0 }));
          g.n++;
          if (!g.sels.includes(e.sel)) g.sels.push(e.sel);
          if (e.prop) g.props.add(e.prop);
          for (const [w, x] of e.byW) if (x === v) g.ws.push(w);
        }
      }
    }
    for (const [v, g] of fixed) {
      const off = !onScale(v);
      const where = noun === 'spacing'
        ? `used ${plural(g.n, 'time')} as ${[...g.props].join(', ')}`
        : `on ${plural(g.sels.length, 'text element')}`;
      const what = noun === 'spacing' ? `${v} px` : `Font size ${v} px`;
      const scaleVals = noun === 'spacing' ? system?.spacing?.scale : system?.type?.scale.filter((x) => x.size).map((x) => x.size);
      const message = off
        ? `${what} is not on the ${scaleText} (nearest ${near(scaleVals, v)} px)${frac(v) ? ' and is fractional' : ''}; ${where}.`
        : `${what} is fractional, usually compounded from em or percentage maths; ${where}.`;
      out.push({ check, severity: 'warning', scale: { kind: 'fixed', value: v, properties: noun === 'spacing' ? [...g.props] : ['font-size'] }, sels: g.sels, message, count: g.n, widths: sortW(g.ws), elements: g.sels.map((s) => ({ sel: s, label: label(s) })) });
    }
    for (const [sig, g] of fluid) {
      const vals = [...new Set(g.byW.values())];
      const nf = vals.filter(frac).length, noff = [...g.byW].filter(([w, v]) => !ok(v, w)).length;
      const lo = Math.min(...vals), hi = Math.max(...vals);
      const what = noun === 'spacing'
        ? `${[...g.props].join(', ')} on ${plural(g.sels.length, 'element')} ${g.props.size === 1 ? 'scales' : 'scale'}`
        : `The font size of ${plural(g.sels.length, 'text element')} scales`;
      if (!system) {
        // The widths the range spans: the widest one still at its first
        // value, and the narrowest one already at its last.
        const pts = [...g.byW].sort((a, b) => a[0] - b[0]);
        const v0 = pts[0][1], v1 = pts.at(-1)[1];
        const from = pts.filter(([, v]) => v === v0).at(-1)[0], to = pts.find(([, v]) => v === v1)[0];
        out.push({ check, severity: 'info', scale: { kind: 'fluid', properties: noun === 'spacing' ? [...g.props] : ['font-size'] }, sels: g.sels, count: g.sels.length, widths: sortW(pts.map(([w]) => w)),
          message: `${what} with the viewport, from ${v0} px at ${from} px wide to ${v1} px at ${to} px wide (${vals.length} values across the sweep, counted as one range in the totals). A fluid range, listed for the record. ${noun === 'type' ? 'A system file can declare it as a fluid step.' : 'With a system file it is checked against the spacing scale; a deliberate range is logged as an override.'}`,
          elements: g.sels.map((s) => ({ sel: s, label: label(s) })) });
        continue;
      }
      out.push({ check, severity: 'warning', scale: { kind: 'fluid', properties: noun === 'spacing' ? [...g.props] : ['font-size'] }, sels: g.sels, count: g.sels.length, widths: sortW(g.bad),
        message: `${what} with the viewport, from ${lo} to ${hi} px across the sweep: ${vals.length} distinct values, ${nf} fractional${system ? `, ${noff} off the ${noun} scale` : ''}. ${noun === 'type' ? 'Declare the range as a fluid step in the system (min, max and the widths between which it scales), or snap it to fixed steps at breakpoints.' : 'Fluid values land between steps at most widths; snap them to the scale at breakpoints, or log the fluid range as an override.'}`,
        elements: g.sels.map((s) => ({ sel: s, label: label(s) })) });
    }
    return { fluidGroups: fluid.size };
  };

  // Spacing
  // A value passes when it is a step of the scale, or when it is where a
  // fluid range the system declares puts it at that width (within 0.5 px,
  // fractions included, since clamp() lands between whole pixels).
  const sp = system?.spacing?.scale;
  const spFluid = system?.spacing?.fluid || [];
  const spEntries = [...obs.spacing].map(([k, byW]) => { const i = k.lastIndexOf('|'); return { sel: k.slice(0, i), prop: k.slice(i + 1), byW }; });
  const spOn = (v) => !sp || sp.some((s) => Math.abs(s - v) < 0.05);
  const spFluidAt = (v, w) => spFluid.some((f) => Math.abs(fluidAt(f, w) - v) <= 0.5);
  judge('spacing-scale', spEntries, (v, w) => (!frac(v) && spOn(v)) || spFluidAt(v, w), spOn, 'spacing scale', 'spacing');

  // Type sizes. A fixed step matches its size; a fluid step matches the size
  // it declares at that width, within FLUID_TOLERANCE px, fractions included.
  const steps = system?.type?.scale;
  const tyEntries = [...obs.type].map(([sel, byW]) => ({ sel, prop: null, byW: new Map([...byW].map(([w, [fs]]) => [w, fs])) }));
  // Several steps can give the same size at a width: two fixed steps that
  // share a size, or two fluid steps whose ranges cross. Each is a candidate.
  const stepsAt = (fs, w) => (steps || []).filter((x) => (x.fluid ? Math.abs(fluidAt(x.fluid, w) - fs) <= FLUID_TOLERANCE : Math.abs(x.size - fs) < 0.05));
  const tyOn = (v) => !steps || steps.some((x) => x.size && Math.abs(x.size - v) < 0.05);
  judge('type-scale', tyEntries, (v, w) => { if (!steps) return !frac(v); const c = stepsAt(v, w); return c.length > 0 && (!frac(v) || c.some((x) => x.fluid)); }, tyOn, 'type scale', 'type');

  // A step is matched on its size, its weight and the role of its family
  // (text or display, from type.families), not on size alone: a bold 18/25
  // heading is not judged as an 18/28 body step, and a regular paragraph
  // does not pass on a bold step's line height. A step without a weight or
  // family accepts any. A run (a strong or a link inside a paragraph, at the
  // paragraph's size) takes the paragraph's step, so only its size counts.
  const fams = system?.type?.families || [];
  const norm = (n) => String(n || '').trim().replace(/^["']|["']$/g, '').toLowerCase();
  const roleOf = (name) => { const n = norm(name); return n ? fams.find((f) => norm(f.name) === n || (f.fallback || []).some((x) => norm(x) === n && !/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-\w+)$/.test(n)))?.role ?? null : null; };
  const fits = (st, wt, fam) => (st.weight == null || Math.abs(st.weight - wt) < 1) && (!st.family || !roleOf(fam) || !roleOf(st.family) || roleOf(st.family) === roleOf(fam));
  const stepText = (st) => `"${st.name}" (weight ${st.weight ?? 'any'}${st.family ? `, ${st.family}` : ''})`;
  if (steps) {
    const wg = new Map();
    for (const [sel, byW] of obs.type) {
      for (const [w, [fs, , wt, fam, run]] of byW) {
        const c = stepsAt(fs, w);
        if (!c.length || run || c.some((st) => fits(st, wt, fam))) continue;
        const role = roleOf(fam);
        const k = `${fs}|${wt}|${role}`;
        let g = wg.get(k);
        if (!g) wg.set(k, (g = { c, fs, wt, fam, role, sels: [], ws: [] }));
        if (!g.sels.includes(sel)) g.sels.push(sel);
        g.ws.push(w);
      }
    }
    for (const [k, g] of wg) {
      const weightOff = !g.c.some((st) => st.weight == null || Math.abs(st.weight - g.wt) < 1);
      out.push({ check: 'type-scale', severity: 'warning', key: 'step|' + k, count: g.sels.length, widths: sortW(g.ws), elements: g.sels.map((s) => ({ sel: s, label: label(s) })),
        message: `${g.fs} px at weight ${g.wt}${g.role ? ` in ${g.fam} (${g.role})` : ''} matches no step: ${weightOff ? 'no step at this size has this weight' : 'the steps at this size with this weight are set in a family of another role'}. The steps at ${g.fs} px are ${g.c.map(stepText).join(', ')}; on ${plural(g.sels.length, 'text element')}. Use a step's weight${g.role ? ' and family' : ''}, or add the step to the system.` });
    }
  }

  // Line heights, against the steps that match the text on size, weight and
  // role (a run: on size only).
  if (steps) {
    const lh = new Map();
    const lhOf = (st, fs) => st.lineHeight ?? fs * st.leading;
    for (const [sel, byW] of obs.type) {
      for (const [w, [fs, l, wt, fam, run]] of byW) {
        const cands = stepsAt(fs, w).filter((st) => run || fits(st, wt, fam));
        if (!cands.length || (l !== 'normal' && cands.some((st) => Math.abs(l - lhOf(st, fs)) <= 0.5))) continue;
        const k = `${fs}/${l}`;
        let g = lh.get(k);
        if (!g) lh.set(k, (g = { cands, fs, l, sels: [], ws: [] }));
        if (!g.sels.includes(sel)) g.sels.push(sel);
        g.ws.push(w);
      }
    }
    for (const [k, g] of lh) {
      const sets = (st) => `${Math.round(lhOf(st, g.fs) * 100) / 100} px${st.leading && !st.lineHeight ? ` (${st.leading} × size)` : ''}`;
      const which = g.cands.length === 1
        ? `the "${g.cands[0].name}" step${g.cands[0].weight != null ? ` (weight ${g.cands[0].weight})` : ''} sets ${sets(g.cands[0])}`
        : `the ${g.cands.length} steps at this size and weight set ${g.cands.map((st) => `${sets(st)} ("${st.name}")`).join(', ')}`;
      out.push({ check: 'type-scale', severity: 'warning', scale: { kind: 'line-height', properties: ['line-height'] }, sels: g.sels, count: g.sels.length, widths: sortW(g.ws), elements: g.sels.map((s) => ({ sel: s, label: label(s) })),
        message: `Line height ${g.l}${g.l === 'normal' ? '' : ' px'} at ${g.fs} px; ${which}; on ${plural(g.sels.length, 'text element')}.` });
    }
  }

  // Distinct values from elements whose values do not follow the viewport.
  const fixedVals = (entries) => {
    const m = {};
    for (const e of entries) { const vals = [...new Set(e.byW.values())]; if (vals.length < 3) for (const v of vals) m[v] = (m[v] || 0) + 1; }
    return Object.entries(m).map(([k, v]) => [parseFloat(k), v]).sort((a, b) => a[0] - b[0]);
  };
  const ranges = (entries) => {
    const groups = new Map();
    for (const e of entries) {
      const vals = [...e.byW.values()];
      if (new Set(vals).size < 3) continue;
      const k = curve(e.byW);
      const g = groups.get(k) || { lo: Math.min(...vals), hi: Math.max(...vals), sels: new Set() };
      g.sels.add(e.sel); groups.set(k, g);
    }
    return [...groups.values()].map(({ lo, hi, sels }) => ({ lo, hi, elements: sels.size })).sort((a, b) => a.lo - b.lo);
  };
  distinct.fixed = { fontSizes: fixedVals(tyEntries), spacing: fixedVals(spEntries) };
  distinct.fluid = { fontSizes: ranges(tyEntries), spacing: ranges(spEntries) };
  // Totals across the sweep, each fluid range counted as one value.
  distinct.sweep = {
    fontSizes: distinct.fixed.fontSizes.length + distinct.fluid.fontSizes.length,
    spacing: distinct.fixed.spacing.length + distinct.fluid.spacing.length,
  };
  // The scale findings' keys, made together; the others keep theirs.
  const scale = keyed(out.filter((f) => f.sels));
  return out.map((f) => (f.sels ? scale.shift() : f));
}

// ------------------------------------------------------------------- fonts
async function fontIssues(cdp, page, res, system, renderedFonts) {
  const reps = res.data.fontReps;
  if (!reps.length) return [];
  const groups = new Map();
  // A variable web font is named by the platform after whichever of its
  // instances it met first ("Inter Tight Light" for a 300–500 face), which
  // changes with the order a run loads things in. A web font is named by the
  // @font-face family its platform name begins with.
  const faces = await page.evaluate(() => [...new Set([...document.fonts].map((f) => f.family.replace(/^["']|["']$/g, '')))]).catch(() => []);
  const faceName = (f) => (f.isCustomFont && faces.filter((n) => f.familyName === n || f.familyName.startsWith(n + ' ')).sort((x, y) => y.length - x.length)[0]) || f.familyName;
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    for (const rep of reps) {
      let fonts = [];
      try {
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-itten-font="${rep.id}"]` });
        if (nodeId) fonts = (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts;
      } catch { /* node gone */ }
      let g = groups.get(rep.group);
      if (!g) groups.set(rep.group, (g = { rep, stray: [], fonts: new Map() }));
      for (const f of fonts) {
        const name = faceName(f);
        const cur = g.fonts.get(name) || { name, ps: f.postScriptName, custom: f.isCustomFont, glyphs: 0 };
        cur.glyphs += f.glyphCount; g.fonts.set(name, cur);
      }
      const odd = fonts.filter((f) => !f.isCustomFont && !/emoji/i.test(f.familyName));
      if (odd.length && fonts.some((f) => f.isCustomFont)) g.stray.push({ rep, odd });
    }
  } finally {
    await page.evaluate(() => document.querySelectorAll('[data-itten-font]').forEach((e) => e.removeAttribute('data-itten-font')));
  }
  const out = [];
  const push = (severity, key, message, els, count) => out.push({ check: 'font-fallback', severity, key, message, count, elements: els, marks: [], crop: 'each' });
  // For typefaces: each face that draws the most of some group's glyphs, with
  // those groups' glyphs and elements.
  const drawn = new Map();
  // A stack counts as one typeface, the one that draws most of its glyphs: what the machine
  // puts in for a script the family has no glyphs for was not chosen.
  const byStack = new Map();
  for (const g of groups.values()) for (const f of g.fonts.values()) {
    const of = byStack.get(g.rep.family) ?? new Map();
    byStack.set(g.rep.family, of.set(f.name, (of.get(f.name) ?? 0) + f.glyphs));
  }
  const faceOf = new Map([...byStack].map(([k, of]) => [k, [...of].sort((a, b) => b[1] - a[1])[0][0]]));
  for (const g of groups.values()) {
    const stack = families(g.rep.family);
    const named = [];
    for (const f of stack) { if (GENERIC.has(f.toLowerCase())) break; named.push(f); }
    const fonts = [...g.fonts.values()].sort((a, b) => b.glyphs - a.glyphs);
    const total = fonts.reduce((n, f) => n + f.glyphs, 0);
    if (!total) continue;
    const main = fonts[0];
    const face = faceOf.get(g.rep.family);
    if (!/emoji/i.test(face)) {
      const d = drawn.get(face) ?? { glyphs: 0, els: [] };
      drawn.set(face, d);
      d.glyphs += total;
      d.els.push(...reps.filter((r) => r.group === g.rep.group).map((r) => r.el));
    }
    const key = `${g.rep.family}|${g.rep.weight}|${g.rep.style}`;
    const n = g.rep.groupSize;
    renderedFonts.set(key, { requested: g.rep.family, weight: g.rep.weight, style: g.rep.style, elements: n, rendered: fonts.map((f) => `${f.name}${f.custom ? ' (web font)' : ''}: ${f.glyphs} glyphs`) });
    if (!named.length) continue;
    const requested = named[0];
    const els = (list) => list.slice(0, 8);
    const groupEls = els(reps.filter((r) => r.group === g.rep.group).map((r) => r.el));
    const where = `${n} text element${n === 1 ? '' : 's'} at weight ${g.rep.weight}${g.rep.style !== 'normal' ? ' ' + g.rep.style : ''}`;
    const verb = n === 1 ? 'renders' : 'render';
    const faces = res.data.fontFaces.filter((f) => norm(f.family) === norm(requested));
    if (system && !system.type.families.some((f) => loose(f.name, requested))) {
      push('warning', 'system|' + requested, `"${requested}" is requested but is not one of the system's families; ${where}.`, groupEls, n);
    }
    if (faces.length) {
      const custom = fonts.filter((f) => f.custom).reduce((s, f) => s + f.glyphs, 0);
      if (faces.every((f) => f.status === 'error')) {
        push('error', 'failed|' + key, `Web font "${requested}" failed to load; ${where} ${verb} in ${main.name} instead.`, groupEls, n);
      } else if (!custom) {
        push('error', 'fallback|' + key, `"${requested}" is declared as a web font but ${where} ${verb} in ${main.name}, a platform fallback.`, groupEls, n);
      } else if (g.stray.length) {
        const names = [...new Set(g.stray.flatMap((x) => x.odd.map((f) => f.familyName)))];
        const glyphs = g.stray.reduce((s, x) => s + x.odd.reduce((t, f) => t + f.glyphCount, 0), 0);
        push('warning', 'glyphs|' + requested + '|' + names.join(','), `${glyphs} glyph${glyphs === 1 ? '' : 's'} in ${g.stray.length} element${g.stray.length === 1 ? '' : 's'} render in ${names.join(', ')} because "${requested}" ${g.rep.weight !== '400' ? `at weight ${g.rep.weight} ` : ''}lacks them. Use a character the font has, or add a font that covers it on purpose.`, els(g.stray.map((x) => x.rep.el)), g.stray.length);
      }
    } else {
      const hit = named.find((f) => drawnBy(f, main));
      // Drawn elsewhere on the page, it is installed: these texts are in a script it has no glyphs for.
      const here = [...groups.values()].some((o) => families(o.rep.family)[0] === requested && [...o.fonts.values()].some((f) => drawnBy(requested, f)));
      if (!here && (!hit || (hit !== requested && !PLATFORM_UI.test(requested)))) {
        push('error', 'local|' + key, `"${requested}" is neither loaded as a web font nor installed here; ${where} ${verb} in ${main.name}${hit ? `, the stack's later choice "${hit}"` : ', which the stack does not name'}.`, groupEls, n);
      }
    }
  }
  // TYP-08: two typefaces, or as many as the system's families when it
  // declares more. A warning against the system; info without one. The
  // elements named are those of the faces past the limit, by glyphs drawn.
  const limit = Math.max(2, system?.type?.families?.length ?? 0);
  if (drawn.size > limit) {
    const faces = [...drawn].sort((a, b) => b[1].glyphs - a[1].glyphs);
    const names = faces.map(([n]) => n);
    out.push({ check: 'typefaces', severity: system ? 'warning' : 'info', key: 'faces', count: names.length, marks: [], crop: 'each', elements: faces.slice(limit).flatMap(([, d]) => d.els).slice(0, 8),
      message: `${names.length} typefaces draw the page's text: ${names.join(', ')}. ${system ? `The system declares ${system.type.families.length} famil${system.type.families.length === 1 ? 'y' : 'ies'}` : 'TYP-08 allows two'}; get further variety from weights and sizes within them.` });
  }
  return out;
}

// ------------------------------------------------------------------ motion
// Easings compared as numbers: keywords become their cubic-bezier.
const EASE_KEYWORDS = { ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1], linear: 'linear' };
const easingOf = (v) => {
  if (Array.isArray(v)) return v;
  const t = String(v).trim().toLowerCase().replace(/\s+/g, ' ');
  if (t in EASE_KEYWORDS) return EASE_KEYWORDS[t];
  const m = t.match(/^cubic-bezier\(([^)]*)\)$/);
  return m ? m[1].split(',').map(Number) : t.replace(/\s*([(),])\s*/g, '$1');
};
const sameEasing = (a, b) => {
  a = easingOf(a); b = easingOf(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.every((x, i) => Math.abs(x - b[i]) < 0.001);
  return a === b;
};
// Properties that make the browser lay the page out again on every frame.
const LAYOUT_PROPS = /^(width|height|min-width|min-height|max-width|max-height|top|right|bottom|left|inset.*|margin.*|padding.*|border(-(top|right|bottom|left))?-width|font-size|line-height|letter-spacing|word-spacing|gap|row-gap|column-gap|flex-basis|grid-template.*)$/;
// Properties that move or resize something; colour and opacity do not.
const MOVEMENT_PROPS = /^(transform|translate|rotate|scale|offset.*|background-position|perspective.*|scroll.*)$/;
// WCAG 2.3.1: the general flash threshold applies to a combined area of
// 25% of a 10° visual field, about 21,824 px² at 1024 × 768.
const FLASH_AREA = 21824;

// The device the CPU is slowed to for frame timing, as a benchmark index
// (motion.js, benchmarkIndex). 400 is what Lighthouse's default 4x slowdown
// makes of a 1600 high-end desktop, inside its mid-tier mobile class (125 to
// 800). Slowing every machine by the same factor instead gives a fast
// machine an easier test than a slow one.
// https://github.com/GoogleChrome/lighthouse/blob/main/docs/throttling.md
export const REFERENCE_INDEX = 400;
// A frame at 60 Hz.
const FRAME_BUDGET = 1000 / 60;

// Measures the page's main thread at full speed, slows it by the ratio to the
// reference, and measures again under the slowdown, each time the better of
// two runs, so a stray task does not set the rate. If that lands more than
// 10% off the reference, the rate is corrected once by the same ratio.
export async function calibrate(page, cdp, reference) {
  const read = async () => Math.max(await page.evaluate(benchmarkIndex), await page.evaluate(benchmarkIndex));
  const index = await read();
  const cpu = { reference, index, rate: 1, slowedIndex: index, corrected: false };
  if (index <= reference * 1.05) return cpu;
  cpu.rate = index / reference;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu.rate });
  cpu.slowedIndex = await read();
  if (Math.abs(cpu.slowedIndex - reference) > reference * 0.1) {
    cpu.rate = Math.max(1, cpu.rate * cpu.slowedIndex / reference);
    cpu.corrected = true;
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu.rate });
    cpu.slowedIndex = await read();
  }
  cpu.rate = Math.round(cpu.rate * 100) / 100;
  return cpu;
}

// Flashing driven by script: class or style changes, with the luminance
// after each, counted in any one second. A count on the controlled clock
// (scriptFlashes) carries `counted`; one read off the wall clock in the
// motion pass carries `timed` and falls under the timing rule.
export function flashToggles(toggles, { timed = false, counted = null } = {}) {
  const out = [];
  for (const t of toggles) {
    const area = t.rect[2] * t.rect[3];
    if (area < FLASH_AREA) continue;
    let best = 0;
    for (let i = 0; i < t.rec.length; i++) {
      let n = 0;
      for (let j = i + 1; j < t.rec.length && t.rec[j][0] - t.rec[i][0] <= 1000; j++) {
        const [x, y] = [t.rec[j - 1][1], t.rec[j][1]];
        if (Math.abs(x - y) >= 0.1 && Math.min(x, y) < 0.8) n++;
      }
      best = Math.max(best, n);
    }
    if (best / 2 > 3) out.push({ check: 'flash', severity: 'error', key: t.sel + '|script', ...(timed ? { timed: best } : {}), ...(counted ? { counted: { ...counted, changes: best } } : {}), count: 1, elements: [{ sel: t.sel, label: t.label, rect: t.rect }], marks: [], crop: 'each',
      message: `A script changes this element's colour ${best} times within one second, ${best / 2} flashes over ${Math.round(area)} px². More than three flashes a second over this much area can trigger seizures (WCAG 2.3.1).` });
  }
  return out;
}

// A script's flashes after load, counted on a controlled clock in a context
// of its own, so the count is the same on any machine. Timers, Date and
// performance.now follow DevTools virtual time (Emulation.setVirtualTimePolicy),
// which is granted one frame (1000/60 ms) at a time; virtual time alone
// leaves animation frames on the real clock, so requestAnimationFrame is
// held and its callbacks are run once per granted frame. The page gets up to
// FLASH_CLOCK.load page-seconds to finish loading, then FLASH_CLOCK.seconds
// are counted. Virtual time cannot be switched off again on a page (the
// 'advance' policy lets time run away), which is why this is not done on the
// pages the other passes measure.
export const FLASH_CLOCK = { seconds: 5, load: 10, fps: 60 };
function flashClockInit() {
  let held = [], next = 1;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => { const id = next++; held.push([id, cb]); return id; };
  window.cancelAnimationFrame = (id) => { held = held.filter(([i]) => i !== id); };
  Object.defineProperty(window, '__ittenFlashClock', { value: { raf, step: () => { const h = held; held = []; const t = performance.now(); for (const [, cb] of h) { try { cb(t); } catch (e) { setTimeout(() => { throw e; }); } } } } });
}
async function scriptFlashes(browser, url, w, each, limit = TIMEOUTS.frame * 1000, getOnly = false) {
  const ctx = await browser.newContext({ ...NO_WORKER, viewport: { width: w, height: VIEW_H }, deviceScaleFactor: 1, colorScheme: 'light', reducedMotion: 'no-preference' });
  watch(ctx);
  try {
    if (getOnly) await readOnly(ctx);
    await ctx.addInitScript(flashClockInit);
    await ctx.addInitScript(motionInit);
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
    // One frame of page time, then the held callbacks. A grant that the browser does not finish in 5 s of real time
    // (a request that never ends holds virtual time) ends the count.
    const frame = async () => {
      let timer;
      const done = new Promise((ok, no) => { cdp.once('Emulation.virtualTimeBudgetExpired', ok); timer = setTimeout(() => no(new Error('page time stopped advancing (a request that does not end)')), 5000); });
      done.catch(() => {});   // if the call below fails first, the timer's rejection has a handler
      try {
        await cdp.send('Emulation.setVirtualTimePolicy', { policy: 'pauseIfNetworkFetchesPending', budget: 1000 / FLASH_CLOCK.fps });
        await done;
      } finally { clearTimeout(timer); }
      // Page time is paused while a callback runs, so one that waits on the clock never returns: the count ends, and
      // the motion pass reads the flashes off its own clock.
      await within(limit, FRAME_STEP, () => page.evaluate(() => window.__ittenFlashClock?.step()));
    };
    let loaded = false;
    const nav = page.goto(url, { waitUntil: 'load', timeout: 60000 }).then(() => { loaded = true; });
    nav.catch(() => {});
    for (let f = 0; f < FLASH_CLOCK.load * FLASH_CLOCK.fps && !loaded; f++) await frame().catch((e) => { if (!/Cannot find context|Execution context was destroyed|navigat/i.test(String(e.message))) throw e; });
    if (!loaded) await Promise.race([nav, new Promise((ok) => setTimeout(ok, 5000))]);
    if (!loaded) throw new Error(`the page did not finish loading in ${FLASH_CLOCK.load} s of page time`);
    const frames = FLASH_CLOCK.seconds * FLASH_CLOCK.fps;
    for (let f = 0; f < frames; f++) await frame();
    const rep = await page.evaluate(motionReport);
    const found = flashToggles(rep.toggles, { counted: { seconds: FLASH_CLOCK.seconds, frames } });
    for (const raw of found) await each(page, raw);
    return { counted: true, seconds: FLASH_CLOCK.seconds, frames, elements: rep.toggles.length, findings: found.length };
  } finally { await ctx.close().catch(() => {}); }
}

async function motionPasses(browser, url, o, system, w, merge, log, T, until) {
  const out = { width: w, animations: 0, durations: [], easings: [], frames: {}, interactions: {}, cpu: null };
  const runs = {};
  for (const mode of ['motion', 'reduced']) {
    const ctx = await browser.newContext({ ...NO_WORKER, viewport: { width: w, height: VIEW_H }, deviceScaleFactor: 1, colorScheme: 'light', reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference' });
    watch(ctx);
    if (o.getOnly) await readOnly(ctx);
    await ctx.addInitScript(motionInit);
    await ctx.addInitScript(lateInit, T.window);
    // Clicks must not leave the page: what was recorded lives in it. Popups
    // are closed, and navigations of the page itself are aborted once it
    // has loaded; a same-document change (a hash, history.pushState) stays.
    let page = null;
    ctx.on('page', (p) => { if (page && p !== page) p.close().catch(() => {}); });
    page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    try {
      await load(page, url, o, T, until);
      await page.route('**/*', (r) => (r.request().isNavigationRequest() && r.request().frame() === page.mainFrame() ? r.abort() : r.fallback()));
      const phase = (p) => page.evaluate((x) => window.__ittenMotion?.setPhase(x), p);
      // Until no animation that ends is still running: 50 ms to 1.2 s.
      const settleMotion = async () => {
        await page.waitForTimeout(50);
        for (let t = 0; t < 23; t++) {
          const busy = await page.evaluate(() => (document.getAnimations?.() ?? []).some((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)).catch(() => false);
          if (!busy) return;
          await page.waitForTimeout(50);
        }
      };
      await phase('idle');
      await page.waitForTimeout(mode === 'motion' ? 2000 : 1000);

      // What to interact with, marked once: elements that declare a
      // transition (hovered), and buttons and toggles that do not navigate
      // (clicked). Focus is reached with Tab, as a keyboard user does.
      const counts = await page.evaluate(() => {
        const ms = (v) => Math.max(0, ...v.split(',').map((x) => parseFloat(x) * (x.trim().endsWith('ms') ? 1 : 1000)));
        const shown = (el) => el.getClientRects().length && !el.closest('svg, canvas, [role="img"], [inert], [aria-hidden="true"]');
        let h = 0, c = 0;
        for (const el of document.body.querySelectorAll('*')) {
          if (h >= 20) break;
          const s = getComputedStyle(el);
          if (ms(s.transitionDuration) + ms(s.transitionDelay) > 0 && shown(el)) el.setAttribute('data-itten-hover', String(h++));
        }
        for (const el of document.body.querySelectorAll('button, [role="button"], [role="switch"], [role="tab"], [aria-expanded], [aria-pressed], summary, input[type="checkbox"], input[type="radio"]')) {
          if (c >= 15) break;
          if (!shown(el) || el.disabled || el.closest('a[href]')) continue;
          // A button in a form submits it unless it says otherwise.
          if (el.localName === 'button' && el.form && el.type !== 'button') continue;
          el.setAttribute('data-itten-click', String(c++));
        }
        return { hover: h, click: c };
      });
      const where = async (q) => page.evaluate((qs) => { const el = document.querySelector(qs); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, q);

      const interact = async (slowed) => {
        const sfx = slowed ? '@ref' : '';
        for (let i = 0; i < counts.hover; i++) {
          const at = await where(`[data-itten-hover="${i}"]`);
          if (!at) continue;
          await page.waitForTimeout(50);
          await phase(`hover:${i}${sfx}`);
          await page.mouse.move(at[0], at[1]);
          await settleMotion();
          await phase(`unhover:${i}${sfx}`);
          await page.mouse.move(1, 1);
          await settleMotion();
        }
        // Tab through the page from the top, up to 40 stops, until focus
        // comes back round or leaves the page.
        // Clicks move the point Tab starts from, so start from a temporary
        // stop at the top of the page.
        await page.evaluate(() => { const s = document.createElement('span'); s.tabIndex = -1; s.setAttribute('data-itten-start', ''); document.body.prepend(s); s.focus({ preventScroll: true }); scrollTo(0, 0); });
        let first = null;
        for (let i = 0; i < 40; i++) {
          await phase(`focus:${i}${sfx}`);
          await page.keyboard.press('Tab');
          const id = await page.evaluate((n) => {
            const el = document.activeElement;
            if (!el || el === document.body) return null;
            if (!el.hasAttribute('data-itten-focus')) el.setAttribute('data-itten-focus', String(n));
            return el.getAttribute('data-itten-focus');
          }, i);
          if (id === null || id === first) break;
          first ??= id;
          await settleMotion();
        }
        await page.evaluate(() => { document.activeElement?.blur?.(); document.querySelector('[data-itten-start]')?.remove(); });
        // Click each button or toggle, then again to put it back, then Escape.
        for (let i = 0; i < counts.click; i++) {
          const q = `[data-itten-click="${i}"]`;
          if (!(await where(q))) continue;
          for (const step of ['click', 'unclick']) {
            await phase(`${step}:${i}${sfx}`);
            try { await page.click(q, { timeout: 1500 }); } catch { break; }
            await settleMotion();
          }
          await page.keyboard.press('Escape');
          await page.mouse.move(1, 1);
          await settleMotion();
        }
        // Scroll the page and each scroll container by wheel, as a reader does.
        if (mode !== 'motion') return;
        const boxes = await page.evaluate(() => {
          const out = [];
          for (const el of document.body.querySelectorAll('*')) {
            if (out.length >= 5) break;
            if (el.hasAttribute('data-itten-scroll')) { out.push(el.getAttribute('data-itten-scroll')); continue; }
            const s = getComputedStyle(el);
            if (!/(auto|scroll)/.test(s.overflowY) || el.scrollHeight <= el.clientHeight + 20 || !el.getClientRects().length) continue;
            el.setAttribute('data-itten-scroll', String(out.length));
            out.push(String(out.length));
          }
          return out;
        });
        for (const b of [null, ...boxes]) {
          let at = [w / 2, VIEW_H / 2];
          if (b !== null) { await page.evaluate((q) => { const el = document.querySelector(q); if (el) el.scrollTop = 0; }, `[data-itten-scroll="${b}"]`); const c = await where(`[data-itten-scroll="${b}"]`); if (!c) continue; at = c; }
          else await page.evaluate(() => scrollTo(0, 0));
          await page.mouse.move(at[0], at[1]);
          await page.waitForTimeout(100);
          await phase(`scroll:${b === null ? 'page' : b}${sfx}`);
          for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(60); }
          await page.waitForTimeout(300);
          await phase('after-scroll');
        }
        await page.evaluate(() => scrollTo(0, 0));
      };

      await interact(false);
      // Again with the CPU slowed to the reference device, for frame timing;
      // motion it starts is recorded as well. A machine already at or below
      // the reference is not slowed, and its first pass stands for both.
      if (mode === 'motion') {
        const cpu = (out.cpu = await calibrate(page, cdp, o.referenceIndex ?? REFERENCE_INDEX));
        log(`  CPU: benchmark index ${cpu.index}, slowed ${cpu.rate}x to ${cpu.slowedIndex} (reference ${cpu.reference})${cpu.corrected ? ', rate corrected once' : ''}`);
        if (cpu.rate > 1) {
          await interact(true);
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        }
      }
      await phase('done');
      const rep = await page.evaluate(motionReport);
      // Selectors for the phases' targets, without the inspector's own attributes.
      const names = await page.evaluate(() => {
        const sel = (el) => {
          if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && document.querySelectorAll('#' + el.id).length === 1) return '#' + el.id;
          if (el === document.body) return 'body';
          const p = el.parentElement, same = p ? [...p.children].filter((c) => c.localName === el.localName) : [];
          return (p ? sel(p) + ' > ' : '') + el.localName + (same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : '');
        };
        const out = {};
        for (const [attr, pre] of [['data-itten-hover', 'hover:'], ['data-itten-scroll', 'scroll:'], ['data-itten-focus', 'focus:'], ['data-itten-click', 'click:']]) {
          for (const el of document.querySelectorAll(`[${attr}]`)) {
            const r = el.getBoundingClientRect();
            let t = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim(); if (t.length > 40) t = t.slice(0, 39) + '…';
            out[pre + el.getAttribute(attr)] = { sel: sel(el), label: el.localName + (el.classList[0] ? '.' + el.classList[0] : '') + (t ? ` "${t}"` : ''), rect: [r.left + scrollX, r.top + scrollY, r.width, r.height].map((v) => Math.round(v * 100) / 100) };
            el.removeAttribute(attr);
          }
        }
        out['scroll:page'] = { sel: 'html', label: 'the page', rect: [0, 0, innerWidth, innerHeight] };
        return out;
      });
      runs[mode] = { rep, names };
      if (mode === 'motion') out.interactions = { hovered: counts.hover, clicked: counts.click, focused: Object.keys(names).filter((k) => k.startsWith('focus:')).length };
      const issues = judgeMotion(mode, rep, names, system, out.cpu);
      const pass = { w, mode: mode === 'motion' ? 'motion' : 'reduced motion', label: `${w} px, ${mode === 'motion' ? 'motion' : 'reduced motion'}`, dpr: 1 };
      for (const raw of issues) await merge(page, raw, pass);
      log(`  ${pass.label}: ${rep ? rep.anims.length : 0} animations, ${issues.length} findings`);
    } finally {
      await ctx.close();
    }
  }
  const rep = runs.motion?.rep;
  if (rep) {
    out.animations = rep.anims.length;
    out.durations = [...new Set(rep.anims.map((a) => a.duration).filter((d) => d > 0))].sort((a, b) => a - b);
    out.easings = [...new Set(rep.anims.filter((a) => a.duration > 0).map((a) => a.easing))].sort();
    // Frame times and long animation frames by what was happening, at full
    // speed and on the reference device: idle, hovering, focusing by Tab,
    // clicking, and scrolling each scroller by name.
    const acc = {};
    const slot = (ph) => {
      const m = ph.match(/^(idle|hover|unhover|focus|click|unclick|scroll)(?::([^@]+))?(@ref)?$/);
      if (!m) return null;
      const kind = { unhover: 'hover', unclick: 'click' }[m[1]] ?? m[1];
      const k = kind === 'scroll' ? (runs.motion.names['scroll:' + m[2]]?.sel ?? ph) : kind;
      return ((acc[k] ??= {})[m[3] ? 'reference' : 'full'] ??= { ds: [], loafs: [] });
    };
    for (const [ph, ds] of Object.entries(rep.frames)) slot(ph)?.ds.push(...ds);
    for (const [ph, ls] of Object.entries(rep.loafs ?? {})) slot(ph)?.loafs.push(...ls);
    for (const [k, byRate] of Object.entries(acc)) {
      out.frames[k] = Object.fromEntries(Object.entries(byRate).filter(([, g]) => g.ds.length).map(([r, g]) => [r, { ...frameStats(g.ds), ...loafStats(g.loafs) }]));
    }
    out.longAnimationFrames = !!rep.loafSupported;
  }
  return out;
}

// Long animation frames: how many, the longest, and the 60 Hz frames they
// cost beyond their own (a frame of d ms spans ceil(d / 16.7) frame slots).
const loafStats = (ls) => ({
  long: ls.length,
  longest: ls.length ? Math.round(Math.max(...ls.map((f) => f.duration))) : 0,
  missed: ls.reduce((n, f) => n + Math.ceil(f.duration / FRAME_BUDGET) - 1, 0),
});

const frameStats = (ds) => {
  const s = [...ds].sort((a, b) => a - b);
  const q = (p) => Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 10) / 10;
  return { frames: s.length, p50: q(0.5), p95: q(0.95), max: Math.round(s.at(-1) * 10) / 10,
    histogram: { '≤17 ms': s.filter((d) => d <= 17.5).length, '≤33 ms': s.filter((d) => d > 17.5 && d <= 34).length, '≤50 ms': s.filter((d) => d > 34 && d <= 50).length, '>50 ms': s.filter((d) => d > 50).length } };
};

function judgeMotion(mode, rep, names, system, cpu) {
  if (!rep) return [];
  const out = [];
  const el = (a) => ({ sel: a.sel, label: a.label + (a.pseudo ? ` ${a.pseudo}` : ''), rect: a.rect });
  const what = (a) => a.kind === 'CSSTransition' ? `The transition of ${a.name}` : a.kind === 'CSSAnimation' ? `The animation "${a.name}"` : `A scripted animation${a.name ? ` "${a.name}"` : ''}`;
  const push = (check, severity, key, a, message) => { if (!a.ignore.includes(check)) out.push({ check, severity, key, count: 1, elements: [el(a)], marks: [], crop: 'each', message }); };
  const anims = rep.anims.filter((a) => a.duration > 0);
  if (mode === 'reduced') {
    // Under Reduce Motion, movement becomes what the system says, and loops
    // stop. Colour and opacity changes are not movement, except where the
    // system says nothing is animated.
    const rm = system?.motion?.reducedMotion ?? 'instant';
    for (const a of anims) {
      const moves = a.props.filter((p) => MOVEMENT_PROPS.test(p) || LAYOUT_PROPS.test(p));
      const loop = a.iterations === Infinity;
      // 0.01 ms is how a page turns a motion off and still has its end event.
      if (!loop && a.duration <= 1) continue;
      if (!moves.length && !loop && rm !== 'none-animated') continue;
      push('reduced-motion', 'warning', `${a.sel}|${a.pseudo}|${a.name}`, a, `${what(a)} still runs with prefers-reduced-motion: reduce${loop ? ', and loops without end' : ''}${moves.length ? `, moving ${moves.join(', ')}` : ''} (${a.duration} ms). The system says movement becomes ${rm === 'fade' ? 'a fade' : rm === 'instant' ? 'an instant change' : 'nothing animated'} under Reduce Motion: stop it in a prefers-reduced-motion: reduce query.`);
    }
    return out;
  }
  const durs = system ? Object.values(system.motion.durations) : null;
  const eases = system ? Object.values(system.motion.easings) : null;
  for (const a of anims) {
    if (durs) {
      const offD = !durs.some((d) => Math.abs(d - a.duration) <= 1);
      const offE = !eases.some((e) => sameEasing(e, a.easing));
      if (offD || offE) {
        const names = (o, f) => Object.entries(o).map(([k, v]) => `${k} ${f(v)}`).join(', ');
        push('motion-timing', 'warning', `${a.sel}|${a.pseudo}|${a.name}|${a.duration}|${a.easing}`, a, `${what(a)} runs ${a.duration} ms with ${a.easing}${offD && offE ? '; neither is' : offD ? '; the duration is not' : '; the easing is not'} in the system (durations: ${names(system.motion.durations, (v) => v + ' ms')}; easings: ${names(system.motion.easings, (v) => (Array.isArray(v) ? `cubic-bezier(${v.join(', ')})` : v))}).`);
      }
    }
    const layout = a.props.filter((p) => LAYOUT_PROPS.test(p));
    if (layout.length) {
      push('motion-layout', 'warning', `${a.sel}|${a.pseudo}|${layout.join(',')}`, a, `${what(a)} animates ${layout.join(', ')}, so the browser lays the page out again on every frame (${a.duration} ms). Animate transform and opacity instead: scale or translate for size and position, clip-path for reveals.`);
    }
    // Flashing: luminance reversals of 10% or more, where the darker state
    // is below 0.8, counted per second over the element's area.
    const area = a.rect[2] * a.rect[3];
    if (area >= FLASH_AREA && a.lums.length >= 2) {
      const L = a.lums;
      let changes = 0;
      const flips = (x, y) => Math.abs(x - y) >= 0.1 && Math.min(x, y) < 0.8;
      for (let i = 1; i < L.length; i++) if (flips(L[i - 1], L[i])) changes++;
      if (!/alternate/.test(a.direction) && a.iterations > 1 && flips(L.at(-1), L[0])) changes++;
      const perSecond = (changes * 1000) / a.duration / 2;
      if (perSecond > 3) {
        push('flash', 'error', `${a.sel}|${a.pseudo}|${a.name}`, a, `${what(a)} flashes ${Math.round(perSecond * 10) / 10} times a second over ${Math.round(area)} px², between relative luminances ${Math.round(Math.min(...L) * 100) / 100} and ${Math.round(Math.max(...L) * 100) / 100}. More than three flashes a second over this much area can trigger seizures (WCAG 2.3.1). Slow it to one flash a second or less, or reduce the change in luminance.`);
      }
    }
  }
  // Flashing driven by script, as this pass's wall clock saw it. What the
  // controlled clock already counted after load is dropped by the caller.
  out.push(...flashToggles(rep.toggles, { timed: true }));
  // Long animation frames while hovering, focusing, clicking or scrolling,
  // at full speed and on the reference device. The browser reports a frame
  // as a long animation frame when it takes over 50 ms, three times the
  // 16.7 ms budget of a 60 Hz display; three or more of them while doing one
  // thing are a visible stall. A hover or a click and the move away from it
  // are counted together. The scripts the browser names in those frames say
  // where the time went.
  const byTarget = new Map();
  for (const [ph, ls] of Object.entries(rep.loafs ?? {})) {
    const m = ph.match(/^(hover|unhover|focus|click|unclick|scroll):([^@]+)(@ref)?$/);
    if (!m) continue;
    const kind = { unhover: 'hover', unclick: 'click' }[m[1]] ?? m[1];
    const who = names[`${kind}:${m[2]}`];
    if (!who) continue;
    const slowed = !!m[3];
    const k = `${who.sel}|${kind}|${slowed ? 'reference' : 'full'}`;
    let g = byTarget.get(k);
    if (!g) byTarget.set(k, (g = { who, kind, slowed, ls: [], frames: 0 }));
    g.ls.push(...ls);
    g.frames += (rep.frames[ph] ?? []).length;
  }
  const where = (x) => {
    let src = '';
    try { src = x.source ? new URL(x.source).pathname : ''; } catch { src = x.source; }
    const what = x.type === 'event-listener' ? `a ${String(x.invoker).split('.on').pop()} listener on ${String(x.invoker).split('.on')[0]}` : x.type === 'user-callback' ? `a callback (${x.invoker})` : `${x.type || 'script'} ${x.invoker || ''}`.trim();
    return `${what}${x.fn ? `, ${x.fn}()` : ''}${src ? ` in ${src}` : ''}`;
  };
  for (const [k, g] of byTarget) {
    if (g.ls.length < 3) continue;
    const st = loafStats(g.ls);
    const shortest = Math.round(Math.min(...g.ls.map((f) => f.duration)));
    const bySource = new Map();
    for (const x of g.ls.flatMap((f) => f.scripts)) {
      const w = where(x);
      bySource.set(w, (bySource.get(w) ?? 0) + x.duration);
    }
    const top = [...bySource.entries()].sort((a, b) => b[1] - a[1])[0];
    const total = g.ls.reduce((n, f) => n + f.duration, 0);
    const doing = { scroll: `scrolling ${g.who.sel === 'html' ? 'the page' : 'this container'}`, hover: 'hovering this element', focus: 'this element took focus', click: 'clicking this element' }[g.kind];
    const speed = g.slowed && cpu ? `, with the CPU slowed ${cpu.rate} times to the reference device (benchmark index ${cpu.slowedIndex}, reference ${cpu.reference}; this machine ${cpu.index})` : ', at full speed';
    out.push({ check: 'frame-timing', severity: 'warning', key: k, timed: st.longest, count: g.ls.length, elements: [g.who], marks: [], crop: 'each',
      message: `While ${doing}${speed}, ${g.ls.length} of ${g.frames} animation frames ran past the ${FRAME_BUDGET.toFixed(1)} ms budget of a 60 Hz display, taking ${shortest === st.longest ? `${st.longest} ms each` : `${shortest} to ${st.longest} ms`}: about ${st.missed} frames missed.${top ? ` Most of that time, ${Math.round(top[1])} of ${Math.round(total)} ms, was spent in ${top[0]}.` : ''} Move the work off the frame: debounce or schedule it, or do less per event.` });
  }
  return out;
}

// ------------------------------------------------------------ optical edge
// Where the ink of a display line's first glyph starts, against the ink of
// the first glyph of the text it aligns with. Each glyph is screenshotted
// with the page's text drawn and again with all text transparent; the first
// column that differs is where the ink starts. Round and pointed letters
// carry side bearings that grow with size, so at display sizes their ink
// sits visibly inside an edge that the boxes share.
async function opticalIssues(page, cands) {
  if (!cands.length) return [];
  cands = cands.slice(0, 12);
  const clipOf = (g, fs) => {
    const x = Math.max(0, Math.floor(g[0] - fs * 0.3)), y = Math.max(0, Math.floor(g[1]));
    return { x, y, width: Math.ceil(g[0] + g[2] - x) + 1, height: Math.max(4, Math.ceil(g[3])) };
  };
  const shots = async () => {
    const out = [];
    for (const c of cands) {
      const pair = [];
      for (const [g, fs] of [[c.glyph, c.fs], [c.refGlyph, c.fs]]) {
        const clip = clipOf(g, fs);
        try { pair.push({ clip, img: decodePng(await page.screenshot({ clip, fullPage: true })) }); } catch { pair.push(null); }
      }
      out.push(pair);
    }
    return out;
  };
  const shown = await shots();
  await wear(page, 'itten-hide-text', '*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; }');
  let hidden;
  try { await settle(page); hidden = await shots(); } finally {
    await shed(page, 'itten-hide-text');
    await settle(page);
  }
  const inkLeft = (a, b) => {
    if (!a || !b || a.img.width !== b.img.width || a.img.height !== b.img.height) return null;
    const { width, height, channels } = a.img;
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        const o = (y * width + x) * channels;
        let d = 0;
        for (let k = 0; k < 3; k++) d += Math.abs(a.img.data[o + k] - b.img.data[o + k]);
        if (d > 96) return a.clip.x + x;
      }
    }
    return null;
  };
  const out = [];
  cands.forEach((c, i) => {
    const ink = inkLeft(shown[i][0], hidden[i][0]), ref = inkLeft(shown[i][1], hidden[i][1]);
    if (ink === null || ref === null) return;
    // A round or pointed letter whose ink only meets the edge already looks
    // indented; one whole pixel short of it, at display size, is reported.
    // A single pixel is the smallest offset the screen can draw and is at
    // the edge of what shows at 1x, so it is listed as info; two or more
    // is a warning.
    const d = ink - ref;
    if (d < 1) return;
    const y = c.glyph[1], h = c.glyph[3];
    out.push({ check: 'optical-margin', severity: d >= 2 ? 'warning' : 'info', key: c.el.sel, count: 1, elements: [c.el], crop: 'marks',
      marks: [{ x1: ref, y1: y, x2: ink, y2: y + h }],
      message: `The ink of the "${c.letter}" at ${c.fs} px starts ${d} px to the right of the ink of the "${c.refLetter}" in ${c.ref.label}, though their boxes share an edge. Round and pointed letters at display sizes need to reach past that edge to look aligned: pull the line left until the ink passes the edge slightly, about ${Math.round(((d + 0.015 * c.fs) / c.fs) * 100) / 100}em with text-indent, and log it as an optical adjustment (CRF-04).` });
  });
  return out;
}

// The region a crop shows: the boxes with 24 px around them, at most 720 ×
// 540 px (else the first box alone), inside the page.
function cropRegion(boxes, dims, given = null) {
  const pad = 24;
  const region = (bs) => {
    const x1 = Math.min(...bs.map((b) => b[0])) - pad, y1 = Math.min(...bs.map((b) => b[1])) - pad;
    const x2 = Math.max(...bs.map((b) => b[0] + b[2])) + pad, y2 = Math.max(...bs.map((b) => b[1] + b[3])) + pad;
    return [x1, y1, x2 - x1, y2 - y1];
  };
  let [x, y, w, h] = given || region(boxes);
  if (!given && (w > 720 || h > 540)) [x, y, w, h] = region([boxes[0]]);
  w = Math.min(w, 720); h = Math.min(h, 540);
  x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
  w = Math.max(8, Math.min(Math.ceil(w), dims[0] - x)); h = Math.max(8, Math.min(Math.ceil(h), dims[1] - y));
  return [x, y, w, h];
}

// ---------------------------------------------------------------- contrast
export const HIDE_TEXT_CSS = '*, *::before, *::after, *::marker, *::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; caret-color: transparent !important; }';
const TEXT_ONLY_CSS = 'html, body, *, *::before, *::after { background: transparent !important; border-color: transparent !important; box-shadow: none !important; outline-color: transparent !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; } img, svg, canvas, video, picture, iframe, object, embed { visibility: hidden !important; }';

// The contrast of a text against the pixels behind it, sampled over its
// lines in each frame given: sorted, lowest first.
function samplesOf(t, a, frames) {
  const samples = [];
  for (const [x, y, w, h] of t.lines) {
    const nx = Math.min(40, Math.max(2, Math.ceil(w / 4))), ny = Math.min(8, Math.max(2, Math.ceil(h / 4)));
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const px = Math.round(x + 1 + ((w - 2) * (i + 0.5)) / nx), py = Math.round(y + 1 + ((h - 2) * (j + 0.5)) / ny);
      frames.forEach((f, fi) => {
        if (px < 0 || py < 0 || px >= f.width || py >= f.height) return;
        const o = (py * f.width + px) * f.channels;
        const bg = [f.data[o], f.data[o + 1], f.data[o + 2]];
        samples.push({ r: ratio(blend(t.color, a, bg), bg), bg, fi });
      });
    }
  }
  return samples.sort((p, q) => p.r - q.r);
}
const floorOf = (t) => { const large = t.size >= 24 || (t.size >= 18.66 && t.weight >= 700); return { large, min: large ? 3 : 4.5 }; };

// What a set of samples says of a text: an error when the median is under
// the floor, a warning when a tenth of the ground is. `of` is the sample
// the message quotes.
function verdict(t, a, samples, min, large) {
  const med = samples[Math.floor(samples.length / 2)], p10 = samples[Math.floor(samples.length * 0.1)];
  const fg = blend(t.color, a, med.bg);
  const f2 = (v) => v.r.toFixed(2);
  if (med.r < min) return { severity: 'error', of: med, message: `Text measures ${f2(med)}:1 against the pixels behind it (needs ${min}:1${large ? ', large text' : ''}). Text ${hex(fg)} over about ${hex(med.bg)}; worst sample ${f2(samples[0])}:1.` };
  if (p10.r < min) return { severity: 'warning', of: p10, message: `Text drops to ${f2(p10)}:1 over a tenth of the background behind it (median ${f2(med)}:1, needs ${min}:1). Text ${hex(fg)}, darkest-contrast background ${hex(p10.bg)}.` };
  return null;
}

// The value a set of frames is judged on: the 10th percentile, by nearest
// rank (of 12 frames, the second lowest; of fewer than 11, the lowest).
export const tenthOf = (values) => [...values].sort((x, y) => x - y)[Math.max(0, Math.ceil(values.length * 0.1) - 1)];

// A text's verdict across frames, from its median and tenth in each
// (docs/CONTRACT.md, "Contrast over a moving background"). Null when it
// passes; `frame` is the index of the frame the judged value was measured in.
export function verdictAcross(per, min, large, text = {}) {
  const meds = per.map((x) => x.med), tenths = per.map((x) => x.p10);
  const M = tenthOf(meds), P = tenthOf(tenths);
  const f2 = (v) => v.toFixed(2);
  const tail = (vs, k, word) => `${text.fg ? `Text ${text.fg}${per[k].bg ? ` ${word} ${hex(word === 'over about' ? per[k].bg : per[k].bg10 ?? per[k].bg)} in that frame` : ''}; f` : 'F'}rame by frame ${vs.map(f2).join(', ')}.`;
  const n = per.length, floor = `needs ${min}:1${large ? ', large text' : ''}`;
  if (M < min) return { severity: 'error', frame: meds.indexOf(M), judged: M, message: `Text measures ${f2(M)}:1 against the moving ground behind it, at the 10th percentile of ${n} frames (${floor}). ${tail(meds, meds.indexOf(M), 'over about')}` };
  if (P < min) return { severity: 'warning', frame: tenths.indexOf(P), judged: P, message: `Text drops to ${f2(P)}:1 over a tenth of the moving ground behind it, at the 10th percentile of ${n} frames (${floor}). ${tail(tenths, tenths.indexOf(P), 'over, at its lowest,')}` };
  return null;
}

// A frame's pixels with the text layer over them, cropped to the elements.
function composite(fr, text, rects) {
  const [x, y, w, h] = cropRegion(rects, [fr.width, Math.min(fr.height, text.height)]);
  const rgba = Buffer.alloc(w * h * 4);
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
    const o = ((y + yy) * fr.width + x + xx) * fr.channels, ot = ((y + yy) * text.width + x + xx) * 4, oi = (yy * w + xx) * 4;
    const al = text.data[ot + 3] / 255;
    for (let k = 0; k < 3; k++) rgba[oi + k] = Math.round(text.data[ot + k] * al + fr.data[o + k] * (1 - al));
    rgba[oi + 3] = 255;
  }
  return { region: [x, y, w, h], png: encodePng(w, h, rgba).toString('base64') };
}

// Contrast across a fixed set of frames. p2 is the page loaded with a frame
// clock (fixedFramesInit); states are the schemes measured on the first
// page, each { sp, cr, ci }. The scene is stepped FRAMES.every frames at a
// time; at each stop every running animation is set to the frame clock's
// time, and the page is captured, text hidden, in each scheme. A text over
// a moving tile, or whose values differ between the frames, is judged on
// the 10th percentile across them, and its finding (if any) replaces the
// two-frame one and lists each frame's value. Other texts keep what the
// first page measured. Throws when the second page is not laid out as the
// first was; the caller then keeps the two-frame result.
async function contrastAcrossFrames(p2, states, limit = TIMEOUTS.frame * 1000) {
  // The page's held callbacks run inside these calls; one that never returns must not hold the width.
  const stepFrames = (n, run) => within(limit, FRAME_STEP, () => (run === undefined ? p2.evaluate((k) => window.__ittenFrames.step(k), n) : p2.evaluate(([k, x]) => window.__ittenFrames.step(k, x), [n, run])));
  const dims = await p2.evaluate(() => [document.documentElement.clientWidth, Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0)]);
  for (const { cr } of states) if (Math.abs(dims[0] - cr.vw) > 1 || Math.abs(dims[1] - cr.docHeight) > 1) throw new Error(`the page loaded for the fixed frames is ${dims[0]} by ${dims[1]} px, not ${cr.vw} by ${cr.docHeight}`);
  if (!(await p2.evaluate(() => window.__ittenFrames?.fixed === true))) throw new Error('the page has no frame clock');
  const painted = () => p2.evaluate(() => new Promise((r) => { const raf = window.__ittenFrames.raf; raf(() => raf(r)); }));
  const shot = (cr, extra = {}) => p2.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: cr.vw, height: Math.min(cr.docHeight, 16000) }, ...extra });
  const scheme = (sp) => p2.emulateMedia({ colorScheme: sp.mode === 'dark' ? 'dark' : 'light' });
  const shots = states.map(() => []), at = [];
  await wear(p2, 'itten-hide-text', HIDE_TEXT_CSS);
  for (let k = 0; k < FRAMES.count; k++) {
    const n = await stepFrames(FRAMES.every);
    await p2.evaluate(async (t) => {
      for (const a of document.getAnimations()) { try { if (a.playState === 'running' || a.playState === 'paused') { a.pause(); a.currentTime = t; } } catch { /* not seekable */ } }
      await Promise.all([...document.querySelectorAll('video')].map((v) => new Promise((r) => {
        if (!(v.duration > 0)) return r();
        v.pause(); v.addEventListener('seeked', r, { once: true }); setTimeout(r, 500);
        v.currentTime = (t / 1000) % v.duration;
      })));
    }, n * FRAMES.ms);
    for (let i = 0; i < states.length; i++) {
      await scheme(states[i].sp);
      await stepFrames(1, false);
      await painted();
      shots[i].push(await shot(states[i].cr));
    }
    at.push(n);
  }
  await shed(p2, 'itten-hide-text');
  for (let i = 0; i < states.length; i++) {
    const { cr, ci } = states[i];
    const texts = cr.data.text, per = texts.map(() => []);
    shots[i].forEach((png) => {
      const f = decodePng(png);
      texts.forEach((t, ti) => {
        const a = t.color[3] * t.opacity;
        if (t.clipText || a < 0.1) return;
        const sm = samplesOf(t, a, [f]);
        if (sm.length) per[ti].push({ med: sm[Math.floor(sm.length / 2)].r, p10: sm[Math.floor(sm.length * 0.1)].r, bg: sm[Math.floor(sm.length / 2)].bg, bg10: sm[Math.floor(sm.length * 0.1)].bg });
      });
    });
    const out = ci.filter((f) => f.check !== 'contrast');
    const kept = new Map(ci.filter((f) => f.check === 'contrast').map((f) => [f.key, f]));
    const moved = [];
    texts.forEach((t, ti) => {
      const p = per[ti];
      if (p.length !== FRAMES.count) { if (kept.has(t.el.sel)) out.push(kept.get(t.el.sel)); return; }
      const varies = p.some((x) => x.med !== p[0].med || x.p10 !== p[0].p10);
      if (!varies && !ci.moving?.has(t)) { if (kept.has(t.el.sel)) out.push(kept.get(t.el.sel)); return; }
      const { large, min } = floorOf(t), a = t.color[3] * t.opacity;
      const v = verdictAcross(p, min, large, { fg: hex(blend(t.color, a, p[0].bg)) });
      if (!v) return;
      const f = { check: 'contrast', severity: v.severity, key: t.el.sel, count: 1, elements: [t.el], marks: [], crop: 'union', movingBackground: true, message: v.message,
        frames: { count: FRAMES.count, every: FRAMES.every, judged: Number(v.judged.toFixed(2)), median: p.map((x) => Number(x.med.toFixed(2))), tenth: p.map((x) => Number(x.p10.toFixed(2))) } };
      out.push(f); moved.push([f, v.frame]);
    });
    if (moved.length) {
      // The crops: the judged frame's ground with the text laid over it.
      await scheme(states[i].sp);
      await wear(p2, 'itten-text-only', TEXT_ONLY_CSS);
      await painted();
      const text = decodePng(await shot(cr, { omitBackground: true }));
      await shed(p2, 'itten-text-only');
      // One decoded frame at a time: a full-page frame is large, and a page chooses how many differ.
      let held = null;
      for (const [f, k] of [...moved].sort((x, y) => x[1] - y[1])) {
        if (held?.k !== k) held = { k, fr: decodePng(shots[i][k]) };
        const fr = held.fr;
        if (text.width === fr.width && text.channels === 4) f.frame = { ...composite(fr, text, f.elements.map((e) => e.rect)), at: { frames: at[k], time: Math.round(at[k] * FRAMES.ms * 10) / 10 } };
      }
    }
    out.drawing = { ...ci.drawing, frames: { count: FRAMES.count, every: FRAMES.every, at } };
    out.moving = ci.moving;
    states[i].ci = out;
  }
}

async function contrastIssues(page, res, coverage, opts = {}) {
  const held = [];
  const texts = res.data.text;
  if (!texts.length) return [];
  const H = Math.min(res.docHeight, 16000);
  await wear(page, 'itten-hide-text', HIDE_TEXT_CSS);
  const frames = [];
  try {
    await settle(page);
    for (let i = 0; i < 2; i++) {
      if (i) await page.waitForTimeout(400);
      // Each frame is captured with the page held, so a scene that draws
      // every frame does not keep the screenshot waiting on the next one.
      const hold = opts.freeze !== false ? await freeze(page) : null;
      try { frames.push(decodePng(await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: res.vw, height: H } }))); }
      finally { if (hold) { held.push(hold.frame); await hold.thaw(); } }
    }
  } finally {
    await shed(page, 'itten-hide-text');
    await settle(page);
  }
  // Where something keeps drawing (a canvas, a video, an animation), the
  // pixels behind the text change between the two frames, 400 ms apart.
  // The page is cut into 16 px tiles; a tile moves when any of 16 points in
  // it changes at all. A still page gives identical pixels in two
  // screenshots, and a slow scene drifts by one step of a channel in 400 ms
  // (HundredLives' clouds: #E8EBE5 to #E9EBE5). A finding
  // over a moving tile is marked movingBackground: its value depends on the
  // frame, so parity reports it and does not fail on it (0.4 judges it
  // across fixed frames). Moving tiles are reported as rectangles.
  const TILE = 16, [f0, f1] = frames;
  const cols = Math.ceil(f0.width / TILE), rows = Math.ceil(Math.min(f0.height, f1.height) / TILE);
  const moving = new Uint8Array(cols * rows);
  if (f0.width === f1.width) for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
    tile: for (let y = ty * TILE + 2; y < Math.min((ty + 1) * TILE, f0.height, f1.height); y += 4) for (let x = tx * TILE + 2; x < Math.min((tx + 1) * TILE, f0.width); x += 4) {
      const o0 = (y * f0.width + x) * f0.channels, o1 = (y * f1.width + x) * f1.channels;
      if (Math.abs(f0.data[o0] - f1.data[o1]) + Math.abs(f0.data[o0 + 1] - f1.data[o1 + 1]) + Math.abs(f0.data[o0 + 2] - f1.data[o1 + 2]) > 0) { moving[ty * cols + tx] = 1; break tile; }
    }
  }
  const over = ([x, y, w, h]) => {
    for (let ty = Math.max(0, Math.floor(y / TILE)); ty <= Math.min(rows - 1, Math.floor((y + h - 1) / TILE)); ty++)
      for (let tx = Math.max(0, Math.floor(x / TILE)); tx <= Math.min(cols - 1, Math.floor((x + w - 1) / TILE)); tx++) if (moving[ty * cols + tx]) return true;
    return false;
  };
  const drawing = [];
  for (let ty = 0, open = new Map(); ty <= rows; ty++) {
    const runs = new Map();
    for (let tx = 0; ty < rows && tx < cols; tx++) if (moving[ty * cols + tx]) { let e = tx; while (e + 1 < cols && moving[ty * cols + e + 1]) e++; runs.set(`${tx}-${e}`, [tx, e]); tx = e; }
    for (const [k, reg] of open) if (runs.has(k)) { reg[3] += TILE; runs.delete(k); } else { drawing.push(reg); open.delete(k); }
    for (const [k, [s, e]] of runs) open.set(k, [s * TILE, ty * TILE, (e - s + 1) * TILE, TILE]);
  }
  // What may draw on its own: an element with a running animation (CSS or
  // Web Animations), and canvas, video, iframe, img (an animated image),
  // embed and object. A moving tile within a tile of none of them is
  // unexplained: something else changed between the two frames. The report
  // gives both counts, so an exemption nothing accounts for shows; the
  // fixtures' still pages must have none (scripts/fixture-test.js).
  const sources = await page.evaluate(() => {
    const els = new Set(document.querySelectorAll('canvas, video, iframe, img, embed, object'));
    for (const a of document.getAnimations()) if (a.playState === 'running' && a.effect?.target) els.add(a.effect.target);
    return [...els].map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height).map((r) => [r.left + scrollX, r.top + scrollY, r.width, r.height]);
  }).catch(() => []);
  let tiles = 0, unexplained = 0;
  for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
    if (!moving[ty * cols + tx]) continue;
    tiles++;
    const x0 = tx * TILE, y0 = ty * TILE;
    if (!sources.some(([x, y, w, h]) => x0 < x + w + TILE && x0 + TILE > x - TILE && y0 < y + h + TILE && y0 + TILE > y - TILE)) unexplained++;
  }
  const out = [];
  out.drawing = { tiles, unexplained, regions: drawing.slice(0, 40) };
  out.moving = new Set();   // the texts over a moving tile, found or not
  for (const t of texts) {
    const a = t.color[3] * t.opacity;
    if (t.clipText || a < 0.1) { coverage.contrastSkipped++; continue; }
    const { large, min } = floorOf(t);
    const samples = samplesOf(t, a, frames);
    if (!samples.length) continue;
    coverage.contrastSamples += samples.length;
    const isMoving = t.lines.some(over);
    if (isMoving) out.moving.add(t);
    const v = verdict(t, a, samples, min, large);
    if (v) out.push({ check: 'contrast', severity: v.severity, key: t.el.sel, count: 1, elements: [t.el], marks: [], crop: 'union', ...(isMoving ? { movingBackground: true, frameOf: v.of.fi } : {}), message: v.message });
  }
  // The crop of a finding over a moving background is made here, from the
  // frame its message was measured in: the background of that frame, with
  // the text laid over it from a screenshot of the text alone (everything
  // else transparent). The text does not move, so when that screenshot is
  // taken does not matter.
  const moved = out.filter((f) => f.movingBackground);
  if (moved.length) {
    let text = null;
    await wear(page, 'itten-text-only', TEXT_ONLY_CSS);
    try {
      await settle(page);
      const hold = opts.freeze !== false ? await freeze(page) : null;
      try { text = decodePng(await page.screenshot({ fullPage: true, omitBackground: true, clip: { x: 0, y: 0, width: res.vw, height: H } })); }
      finally { await hold?.thaw(); }
    } catch { /* no text layer: the crop is taken on a page loaded again */ } finally {
      await shed(page, 'itten-text-only');
      await settle(page);
    }
    for (const f of moved) {
      const fr = frames[f.frameOf];
      if (!text || !fr || text.width !== fr.width || text.channels !== 4) continue;
      f.frame = { ...composite(fr, text, f.elements.map((e) => e.rect)), ...(held[f.frameOf] ? { at: held[f.frameOf] } : {}) };
    }
    for (const f of moved) delete f.frameOf;
  }
  return out;
}

// --------------------------------------------------------------------- CLI
// The inspector's command line (docs/CONTRACT.md, "Command line").
const CLI = {
  name: 'inspect.js',
  usage: 'node itten/inspector/inspect.js <url> [--system itten.system.json] [--out itten-report] [--fast | --full] (docs/CONTRACT.md lists every flag)',
  positional: [0, 1],
  flags: {
    version: 'flag', validate: 'value', system: 'value', out: 'value', fast: 'flag', full: 'flag', widths: 'value', 'key-widths': 'value',
    'no-breakpoint-widths': 'flag', 'no-engines': 'flag', 'no-motion': 'flag', 'get-only': 'flag', engines: 'value', workers: 'value', shard: 'value', merge: 'value',
    'wait-for': 'value', settle: 'value', 'reference-index': 'value', 'slow-to': 'value', watchdog: 'value',
    baseline: 'value', page: 'value', 'write-baseline': 'optional', 'fail-on': 'value',
  },
  docs: 'docs/reference/inspect.md',
};
const parseWidths = (s) => {
  if (s.includes(':')) { const [a, b, st] = s.split(':').map(Number); const out = []; for (let w = a; w <= b; w += st) out.push(w); return out; }
  return s.split(',').map(Number);
};

// Run as a command, by any path: Node resolves this module's own URL through
// symlinks, so the path it was started by is compared the same way (on macOS
// /var is a link to /private/var, and an installed skill can sit behind one).
const startedAsCommand = () => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } };
if (startedAsCommand()) {
  // An unknown flag ends here with exit 64: nothing is run and nothing written.
  const args = readArgs(process.argv.slice(2), CLI);
  // Before anything else, and whatever follows it: --version runs nothing.
  if (args.version !== undefined) { console.log(versionLine()); process.exit(0); }
  if (args.validate) {
    // A readable JSON file that is not a valid system is this command's
    // answer (1); a file it cannot read as JSON is bad input (64).
    const errors = systemErrors(inputJSON(CLI, '--validate', args.validate));
    if (errors.length) { console.error(`${args.validate} is not valid:\n  ` + errors.join('\n  ')); process.exit(1); }
    console.log(`${args.validate} is valid.`);
    process.exit(0);
  }
  const url = args._[0];
  if (!url) bad(CLI, 'no URL given');
  let system = null;
  if (args.system) {
    system = inputJSON(CLI, '--system', args.system);
    const errors = systemErrors(system);
    if (errors.length) badInput(CLI, `--system ${args.system} is not a valid system file: ${errors.join('; ')}`);
  }
  const out = args.out || 'itten-report';
  outputPath(CLI, '--out', out);
  const baselineInput = (label, path) => { try { asBaseline(inputJSON(CLI, label, path), path); } catch (e) { badInput(CLI, `${label} ${e.message}`); } };
  if (typeof args.baseline === 'string') baselineInput('--baseline', args.baseline);
  const wb = args['write-baseline'] ? (typeof args['write-baseline'] === 'string' ? args['write-baseline'] : 'itten-baseline.json') : undefined;
  // A baseline that exists is read before it is written again: it keeps its note.
  if (wb) { if (existsSync(wb)) baselineInput('--write-baseline', wb); else outputPath(CLI, '--write-baseline', wb, { folder: false }); }
  let shard;
  if (args.shard) {
    const m = String(args.shard).match(/^(\d+)\/(\d+)$/);
    if (!m || +m[1] < 1 || +m[1] > +m[2]) bad(CLI, `--shard takes i/n, as 2/3, not "${args.shard}"`);
    shard = { i: +m[1], n: +m[2] };
  }
  if (args.fast && args.full) bad(CLI, '--fast and --full are different tiers; give one');
  if (args.workers !== undefined && !(Number(args.workers) >= 1)) bad(CLI, `--workers takes a number of 1 or more, not "${args.workers}"`);
  const mergeFrom = typeof args.merge === 'string' ? args.merge.split(',').filter(Boolean) : undefined;
  if (mergeFrom) {
    for (const d of mergeFrom) {
      if (!/\.json$/.test(d)) inputFolder(CLI, '--merge', d);
      const f = /\.json$/.test(d) ? d : join(d, 'shard.json');
      const s = inputJSON(CLI, '--merge', f);
      if (!s?.shard || !Array.isArray(s.plan?.jobs) || typeof s.results !== 'object') badInput(CLI, `--merge ${f} is not an Itten shard (no "shard", "plan" and "results")`);
    }
    try { readShards(mergeFrom, url); } catch (e) { badInput(CLI, `--merge: ${e.message}`); }
  }
  // Errors and warnings fail a run unless --fail-on says otherwise; info never does.
  const failOn = String(args['fail-on'] ?? 'warning').replace(/s$/, '');
  if (!['error', 'warning', 'never'].includes(failOn)) bad(CLI, `--fail-on takes error, warning or never, not "${args['fail-on']}"`);
  const report = await inspect(url, {
    workers: args.workers !== undefined ? Number(args.workers) : undefined, shard,
    mergeFrom,
    aroundBreakpoints: args['no-breakpoint-widths'] ? false : undefined,
    system, systemPath: args.system || null, out, full: !!args.full, fast: !!args.fast,
    widths: args.widths ? parseWidths(args.widths) : undefined,
    keyWidths: args['key-widths'] ? parseWidths(args['key-widths']) : undefined,
    motion: args['no-motion'] ? false : undefined,
    getOnly: !!args['get-only'],
    engines: args['no-engines'] ? [] : typeof args.engines === 'string' ? args.engines.split(',').filter(Boolean) : undefined,
    waitFor: typeof args['wait-for'] === 'string' ? args['wait-for'] : undefined,
    settle: args.settle ? Number(args.settle) : undefined,
    referenceIndex: args['reference-index'] ? Number(args['reference-index']) : undefined,
    slowTo: args['slow-to'] ? Number(args['slow-to']) : undefined,
    watchdog: args.watchdog !== undefined ? Number(args.watchdog) : undefined,
    baseline: typeof args.baseline === 'string' ? args.baseline : undefined,
    page: typeof args.page === 'string' ? args.page : undefined,
    writeBaseline: wb,
  }).catch((e) => {
    // The run failed inside the tool and judged nothing: say so in report.json, with the error, if it can still be written.
    if (!shard) try { mkdirSync(resolve(out), { recursive: true }); writeFileSync(join(resolve(out), 'report.json'), JSON.stringify(refusedReport(url, `the run failed: ${String(e.message || e).split('\n')[0]}`), null, 2)); } catch { /* the error below says why */ }
    console.error(failureText(CLI, e));
    process.exit(EXIT.internal);
  });
  // Refused inside the run (blocked): nothing was judged and there is nothing more to print.
  if (report.status === 'refused') { console.error(`Nothing was judged: ${report.reason}.`); process.exit(exitCode('refused', 0, report.blocked === true)); }
  if (report.shard) process.exit(0);
  const s = report.summary;
  console.log(`\n${s.error} errors, ${s.warning} warnings, ${s.info} info. Report: ${join(out, 'report.html')}`);
  if (report.status !== 'complete') console.log(`Partial run: ${report.reason}`);
  const b = report.baseline;
  if (b) console.log(b.found ? `Against ${b.file}: ${b.new.length} new, ${b.fixed.length} fixed.` : `${b.file} has no entry for ${b.page}.`);
  if (args['write-baseline']) console.log(`Baseline written for this page to ${typeof args['write-baseline'] === 'string' ? args['write-baseline'] : 'itten-baseline.json'}.`);
  if (report.blocked) console.error('The server failed every job twice; only the first load was judged. Trying again may work.');
  // The shared exit codes: 1 with a failing finding, complete or partial; 3
  // for a partial run without one; 2 refused; 75 blocked; 0 otherwise. With --baseline,
  // only new findings and findings that got worse fail the run.
  const nFailing = failing(report, failOn).length;
  if (nFailing) console.log(`${nFailing} failing at --fail-on ${failOn}.`);
  process.exit(exitCode(report.status, nFailing, report.blocked === true));
}
